import { z } from "zod";

export const MAX_MESSAGE_LENGTH = 100000;
export const MAX_ATTACHMENTS = 5;
export const MAX_IMAGE_ATTACHMENT_SIZE_BYTES = 2 * 1024 * 1024;
export const MAX_DOCUMENT_ATTACHMENT_SIZE_BYTES = 5 * 1024 * 1024;
export const agentModeSchema = z.enum(["STANDARD", "CLONE", "TAILOR"]);
export type AgentMode = z.infer<typeof agentModeSchema>;
export const DEFAULT_AGENT_MODE: AgentMode = "STANDARD";
export const AGENT_MODE_OPTIONS: Array<{ value: AgentMode; label: string }> = [
  { value: "STANDARD", label: "Standard mode" },
  { value: "CLONE", label: "Clone mode" },
  { value: "TAILOR", label: "Tailor mode" },
];
export const codingProviderSchema = z.enum(["GPT", "CLAUDE"]);
export type CodingProvider = z.infer<typeof codingProviderSchema>;
export const DEFAULT_CODING_PROVIDER: CodingProvider = "GPT";
export const CODING_PROVIDER_OPTIONS: Array<{ value: CodingProvider; label: string }> = [
  { value: "GPT", label: "GPT" },
  { value: "CLAUDE", label: "Claude" },
];

const CLONE_INTENT_PATTERN =
  /\b(clone|recreate|replicate|copy|match|mirror|same as|look like|pixel[-\s]?perfect|exact|identical)\b/i;

const REFERENCE_BUILD_PATTERN =
  /\b(build|create|make|implement)\b[\s\S]{0,80}\b(this|that|same)\b[\s\S]{0,80}\b(page|landing page|design|ui|layout|site|website|screen|screenshot|image|figma|reference)\b/i;

const hasVisualReferenceAttachments = (
  attachments: Array<Pick<MessageAttachmentInput, "type">>,
) => {
  return attachments.some((attachment) => {
    return attachment.type === "IMAGE" || attachment.type === "FIGMA";
  });
};

export const detectCloneMode = ({
  value,
  attachments,
}: {
  value: string;
  attachments: Array<Pick<MessageAttachmentInput, "type">>;
}) => {
  if (!hasVisualReferenceAttachments(attachments)) {
    return false;
  }

  const normalized = value.trim();
  if (!normalized) {
    return true;
  }

  if (CLONE_INTENT_PATTERN.test(normalized)) {
    return true;
  }

  return REFERENCE_BUILD_PATTERN.test(normalized);
};

export const resolveAgentMode = ({
  requestedMode,
  value,
  attachments,
}: {
  requestedMode?: AgentMode;
  value: string;
  attachments: Array<Pick<MessageAttachmentInput, "type">>;
}): AgentMode => {
  if (requestedMode) {
    return requestedMode;
  }

  return detectCloneMode({ value, attachments }) ? "CLONE" : DEFAULT_AGENT_MODE;
};

export const messageAttachmentSchema = z
  .object({
    type: z.enum(["IMAGE", "FIGMA", "PDF", "TEXT"]),
    url: z.string().min(1, { message: "Attachment URL is required" }),
    name: z.string().min(1).max(255).optional(),
    mimeType: z.string().min(1).max(100).optional(),
    size: z.number().int().positive().max(MAX_DOCUMENT_ATTACHMENT_SIZE_BYTES).optional(),
  })
  .superRefine((attachment, ctx) => {
    if (attachment.type === "FIGMA") {
      const isFigmaUrl = /^https?:\/\/(www\.)?figma\.com\/(file|design|proto)\//.test(
        attachment.url,
      );

      if (!isFigmaUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Invalid Figma URL",
          path: ["url"],
        });
      }
      return;
    }

    if (attachment.type === "IMAGE") {
      const isImageUrl = /^https?:\/\//.test(attachment.url);
      const isImageDataUrl = attachment.url.startsWith("data:image/");

      if (!isImageUrl && !isImageDataUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Invalid image source",
          path: ["url"],
        });
      }
      return;
    }

    if (attachment.type === "PDF") {
      const isPdfUrl = /^https?:\/\//.test(attachment.url);
      const isPdfDataUrl = attachment.url.startsWith("data:application/pdf");
      if (!isPdfUrl && !isPdfDataUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Invalid PDF source",
          path: ["url"],
        });
      }
      return;
    }

    const isTextUrl = /^https?:\/\//.test(attachment.url);
    const isTextDataUrl = attachment.url.startsWith("data:text/");
    if (!isTextUrl && !isTextDataUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid text file source",
        path: ["url"],
      });
    }
  });

export const messageAttachmentsSchema = z.array(messageAttachmentSchema).max(MAX_ATTACHMENTS);

export const messageValueSchema = z
  .string()
  .max(MAX_MESSAGE_LENGTH, { message: "Value is too long" })
  .transform((value) => value.trim());

export type MessageAttachmentInput = z.infer<typeof messageAttachmentSchema>;
