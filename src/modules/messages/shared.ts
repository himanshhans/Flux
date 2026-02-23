import { z } from "zod";

export const MAX_MESSAGE_LENGTH = 50000;
export const MAX_ATTACHMENTS = 5;
export const MAX_IMAGE_ATTACHMENT_SIZE_BYTES = 2 * 1024 * 1024;
export const MAX_DOCUMENT_ATTACHMENT_SIZE_BYTES = 5 * 1024 * 1024;
export const agentModeSchema = z.enum(["STANDARD", "TAILOR"]);
export type AgentMode = z.infer<typeof agentModeSchema>;
export const DEFAULT_AGENT_MODE: AgentMode = "STANDARD";
export const AGENT_MODE_OPTIONS: Array<{ value: AgentMode; label: string }> = [
  { value: "STANDARD", label: "Standard mode" },
  { value: "TAILOR", label: "Tailor mode" },
];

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
