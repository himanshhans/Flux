import { inngest } from "./client";
import { anthropic, createAgent, createNetwork, createState, createTool, type Message, openai, type Tool } from '@inngest/agent-kit';
import { Sandbox } from "@e2b/code-interpreter";
import { getSandbox, lastAssistantTextMessageContent } from "./utils";
import { z } from "zod";
import { CLONE_PROMPT, FRAGMENT_TITLE_PROMPT, PROMPT, RESPONSE_PROMPT, TAILOR_PROMPT } from "@/prompt";
import { prisma } from "@/lib/db";
import { SANDBOX_TIMEOUT } from "./types";
import {
  DEFAULT_CODING_PROVIDER,
  type AgentMode,
  type CodingProvider,
  type MessageAttachmentInput,
  resolveAgentMode,
} from "@/modules/messages/shared";
import { analyzeDesignReferences, buildVisionBrief, type VisionAnalysis } from "./vision";

interface AgentState {
  summary: string;
  files: { [path: string]: string };
};

const OPENAI_CODE_MODEL = process.env.OPENAI_CODE_MODEL ?? "gpt-5.1";
const ANTHROPIC_CODE_MODEL = process.env.ANTHROPIC_CODE_MODEL ?? "claude-sonnet-4-20250514";
const ANTHROPIC_CODE_MAX_TOKENS = Number(process.env.ANTHROPIC_CODE_MAX_TOKENS ?? "6400");
const CODE_AGENT_RUN_TIMEOUT_MS = Number(process.env.CODE_AGENT_RUN_TIMEOUT_MS ?? "420000");
const DEFAULT_NETWORK_MAX_ITER = 15;
const TAILOR_NETWORK_MAX_ITER = Number(process.env.TAILOR_NETWORK_MAX_ITER ?? "8");
const DEFAULT_HISTORY_LIMIT = 7;
const TAILOR_HISTORY_LIMIT = Number(process.env.TAILOR_HISTORY_LIMIT ?? "3");
const TAILOR_HISTORY_CONTEXT_CHARS = Number(process.env.TAILOR_HISTORY_CONTEXT_CHARS ?? "8000");
const MAX_TAILOR_JSON_INPUT_CHARS = Number(process.env.MAX_TAILOR_JSON_INPUT_CHARS ?? "160000");

type AttachmentContextItem = {
  type: "IMAGE" | "FIGMA" | "PDF" | "TEXT";
  url: string;
  name?: string | null;
  mimeType?: string | null;
};

const MAX_TEXT_ATTACHMENT_CHARS = 12000;
const MAX_TAILOR_JSON_SCAN_CHARS = 1_000_000;
const JSON_CODE_BLOCK_REGEX = /```(?:json)?\s*([\s\S]*?)```/gi;
const JSON_CONFIG_BLOCK_REGEX = /<JSON_CONFIG>\s*([\s\S]*?)\s*<\/JSON_CONFIG>/gi;

const parseDataUrl = (value: string) => {
  const match = /^data:([^;,]+)?(?:;charset=[^;,]+)?(;base64)?,([\s\S]*)$/i.exec(value);
  if (!match) {
    return null;
  }

  return {
    mimeType: (match[1] || "").toLowerCase(),
    isBase64: Boolean(match[2]),
    data: match[3] ?? "",
  };
};

const extractTextFromAttachment = (
  attachment: AttachmentContextItem,
  options?: { maxChars?: number },
) => {
  if (attachment.type !== "TEXT") {
    return "";
  }

  const parsed = parseDataUrl(attachment.url);
  const normalizedAttachmentMime = (attachment.mimeType ?? "").toLowerCase();
  const isTextLikeMime =
    parsed?.mimeType.startsWith("text/") ||
    parsed?.mimeType === "application/json" ||
    parsed?.mimeType === "application/octet-stream" ||
    normalizedAttachmentMime.startsWith("text/") ||
    normalizedAttachmentMime === "application/json" ||
    normalizedAttachmentMime === "application/octet-stream";

  if (!parsed || !isTextLikeMime) {
    return "";
  }

  try {
    const decoded = parsed.isBase64
      ? Buffer.from(parsed.data, "base64").toString("utf-8")
      : decodeURIComponent(parsed.data);
    const maxChars = options?.maxChars ?? MAX_TEXT_ATTACHMENT_CHARS;
    return decoded.trim().slice(0, maxChars);
  } catch {
    return "";
  }
};

const isParsableJsonObject = (input: string) => {
  const candidate = input.trim();
  if (!candidate) {
    return false;
  }

  try {
    const parsed = JSON.parse(candidate) as unknown;
    return typeof parsed === "object" && parsed !== null;
  } catch {
    return false;
  }
};

const extractJsonCandidates = (input: string) => {
  const trimmed = input.trim();
  const candidates = new Set<string>();

  if (!trimmed) {
    return [];
  }

  candidates.add(trimmed);

  for (const match of input.matchAll(JSON_CODE_BLOCK_REGEX)) {
    if (match[1]) {
      candidates.add(match[1].trim());
    }
  }

  for (const match of input.matchAll(JSON_CONFIG_BLOCK_REGEX)) {
    if (match[1]) {
      candidates.add(match[1].trim());
    }
  }

  const firstBrace = input.indexOf("{");
  const lastBrace = input.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.add(input.slice(firstBrace, lastBrace + 1).trim());
  }

  return Array.from(candidates).filter(Boolean);
};

const extractTailorJsonConfig = (value: string, attachments: AttachmentContextItem[]) => {
  const candidateSources: string[] = [value];

  for (const attachment of attachments) {
    if (attachment.type !== "TEXT") {
      continue;
    }

    const text = extractTextFromAttachment(attachment, {
      maxChars: MAX_TAILOR_JSON_SCAN_CHARS,
    });
    if (text) {
      candidateSources.push(text);
    }
  }

  for (const source of candidateSources) {
    const candidates = extractJsonCandidates(source);
    for (const candidate of candidates) {
      if (!isParsableJsonObject(candidate)) {
        continue;
      }

      try {
        const parsed = JSON.parse(candidate) as unknown;
        const json = JSON.stringify(parsed);
        if (!json) {
          continue;
        }

        return json.slice(0, MAX_TAILOR_JSON_INPUT_CHARS);
      } catch {
        continue;
      }
    }
  }

  return null;
};

const getTailorVisualReferenceBlock = (attachments: AttachmentContextItem[]) => {
  const lines: string[] = [];

  for (const [index, attachment] of attachments.entries()) {
    if (attachment.type === "FIGMA") {
      lines.push(`${index + 1}. FIGMA: ${attachment.url}`);
      continue;
    }

    if (attachment.type === "IMAGE") {
      const name = attachment.name ? ` (${attachment.name})` : "";
      lines.push(`${index + 1}. IMAGE${name}: attached screenshot reference`);
    }
  }

  return lines.join("\n").trim();
};

const hasSufficientVisionDetail = (analysis: VisionAnalysis | null) => {
  if (!analysis) {
    return false;
  }

  const detailCount =
    analysis.pageStructure.length +
    analysis.layout.length +
    analysis.components.length +
    analysis.textContent.length +
    analysis.styleTokens.colors.length +
    analysis.styleTokens.typography.length;

  return Boolean(analysis.summary.trim()) && detailCount >= 6;
};

const getAttachmentContext = (attachments: AttachmentContextItem[]) => {
  if (attachments.length === 0) {
    return "";
  }

  const lines = attachments.map((attachment, index) => {
    if (attachment.type === "FIGMA") {
      return `${index + 1}. Figma design: ${attachment.url}`;
    }

    if (attachment.type === "PDF") {
      const name = attachment.name ? ` (${attachment.name})` : "";
      return `${index + 1}. PDF reference${name} attached`;
    }

    if (attachment.type === "TEXT") {
      const name = attachment.name ? ` (${attachment.name})` : "";
      const text = extractTextFromAttachment(attachment);
      if (text) {
        return `${index + 1}. Text reference${name} content:\n${text}`;
      }

      return `${index + 1}. Text reference${name} attached`;
    }

    const name = attachment.name ? ` (${attachment.name})` : "";
    return `${index + 1}. Image reference${name} attached`;
  });

  return `\n\nDesign references:\n${lines.join("\n")}`;
};

const formatMessageWithAttachments = (
  content: string,
  attachments: AttachmentContextItem[],
) => {
  return `${content}${getAttachmentContext(attachments)}`.trim();
};

const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage: string,
) => {
  return await new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(errorMessage));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timeout);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeout);
        reject(error);
      });
  });
};

export const codeAgentFunction = inngest.createFunction(
  { id: "code-agent" },
  { event: "code-agent/run" },
  async ({ event, step }) => {
    const attachments = (event.data.attachments ?? []) as MessageAttachmentInput[];

    const requestedMode: AgentMode | undefined = (() => {
      if (
        event.data.mode === "STANDARD" ||
        event.data.mode === "CLONE" ||
        event.data.mode === "TAILOR"
      ) {
        return event.data.mode;
      }

      return undefined;
    })();

    const selectedMode = resolveAgentMode({
      requestedMode,
      value: event.data.value ?? "",
      attachments,
    });

    const sandboxId = await step.run("get-sandbox-id", async () =>{
      const sandbox = await Sandbox.create("flux-nextjs-test-2");
      await sandbox.setTimeout(SANDBOX_TIMEOUT);
      return sandbox.sandboxId;
    });

    const previousMessages = await step.run("get-previous-messages", async () => {
      const formattedMessages: Message[] = [];

      const messages = await prisma.message.findMany({
        where: {
          projectId: event.data.projectId,
        },
        include: {
          attachments: true,
        },
        orderBy: {
          createdAt: "desc",
        },
        take: selectedMode === "TAILOR" ? TAILOR_HISTORY_LIMIT : DEFAULT_HISTORY_LIMIT,
      });

      for (const message of messages) {
        const formattedContent = formatMessageWithAttachments(message.content, message.attachments);
        const boundedContent =
          selectedMode === "TAILOR"
            ? formattedContent.slice(0, TAILOR_HISTORY_CONTEXT_CHARS)
            : formattedContent;

        formattedMessages.push({
          type: "text",
          role: message.role === "ASSISTANT" ? "assistant" : "user",
          content: boundedContent,
        })
      }

      return formattedMessages.reverse();
    });

    const state = createState<AgentState>(
      {
        summary: "",
        files: {},
      },
      {
        messages: previousMessages,
      },
    );
    const tailorJsonConfig =
      selectedMode === "TAILOR"
        ? extractTailorJsonConfig(
            event.data.value ?? "",
            attachments as AttachmentContextItem[],
          )
        : null;
    const tailorVisualReferenceBlock =
      selectedMode === "TAILOR"
        ? getTailorVisualReferenceBlock(attachments as AttachmentContextItem[])
        : "";

    if (selectedMode === "TAILOR") {
      const hasVisualReference = attachments.some((attachment) => {
        return attachment.type === "FIGMA" || attachment.type === "IMAGE";
      });
      const hasJsonConfig = Boolean(tailorJsonConfig);

      if (!hasVisualReference || !hasJsonConfig) {
        const missing: string[] = [];
        if (!hasJsonConfig) {
          missing.push("parseable JSON_CONFIG");
        }
        if (!hasVisualReference) {
          missing.push("visual reference (Figma URL or image)");
        }

        await step.run("save-tailor-input-error", async () => {
          return await prisma.message.create({
            data: {
              projectId: event.data.projectId,
              content: `Tailor mode requires both structured JSON config and a visual reference. Missing: ${missing.join(", ")}.`,
              role: "ASSISTANT",
              type: "ERROR",
            },
          });
        });

        return {
          url: "",
          title: "Fragment",
          files: {},
          summary: "",
        };
      }
    }

    const selectedCodingProvider: CodingProvider =
      event.data.codingProvider === "CLAUDE" || event.data.codingProvider === "GPT"
        ? event.data.codingProvider
        : DEFAULT_CODING_PROVIDER;

    if (selectedCodingProvider === "CLAUDE" && !process.env.ANTHROPIC_API_KEY) {
      await step.run("save-claude-config-error", async () => {
        return await prisma.message.create({
          data: {
            projectId: event.data.projectId,
            content: "Claude was selected, but ANTHROPIC_API_KEY is missing in the Inngest runtime.",
            role: "ASSISTANT",
            type: "ERROR",
          },
        });
      });

      return {
        url: "",
        title: "Fragment",
        files: {},
        summary: "",
      };
    }

    const codeModel =
      selectedCodingProvider === "CLAUDE"
        ? anthropic({
            model: ANTHROPIC_CODE_MODEL,
            defaultParameters: {
              temperature: 0,
              max_tokens: Number.isFinite(ANTHROPIC_CODE_MAX_TOKENS)
                ? ANTHROPIC_CODE_MAX_TOKENS
                : 6400,
            },
          })
        : openai({
            model: OPENAI_CODE_MODEL,
            defaultParameters: {
              temperature: 0,
            },
          });

    const selectedPrompt =
      selectedMode === "TAILOR"
        ? TAILOR_PROMPT
        : selectedMode === "CLONE"
          ? `${CLONE_PROMPT}\n\n${PROMPT}`
          : PROMPT;

    const codeAgent = createAgent<AgentState>({
    name: 'code-agent',
    description: 'An expert coding agent',
    system: selectedPrompt,
    model: codeModel,
    tools: [
      createTool({
        name: "terminal",
        description: "Use the terminal to run commands",
        parameters: z.object({
          command: z.string(),
        }),
        handler: async ({ command }, { step }) =>{
          return await step?.run("terminal", async () =>{
            const buffers = { stdout: "", stderr: "" };

            try{
              const sandbox = await getSandbox(sandboxId);
              const result = await sandbox.commands.run(command, {
                onStdout: (data: string) => {
                  buffers.stdout += data;
                },
                onStderr: (data: string) => {
                  buffers.stderr += data;
                }
              });
              return result.stdout;
            } catch (e) {
              console.error(
                `Command failed: ${e} \nstdout: ${buffers.stdout}\nstderr: ${buffers.stderr}`,
              );
              return `Command failed: ${e} \nstdout: ${buffers.stdout}\nstderr: ${buffers.stderr}`;
            }
          });
        },
      }),
      createTool({
        name: "createOrUpdateFiles",
        description: "Create or Update files in the sandbox",
        parameters: z.object({
          files: z.array(
            z.object({
              path: z.string(),
              content: z.string(),
            }),
          ),
        }),
        handler: async (
          { files },
          { step,network }: Tool.Options<AgentState>
        ) => {
          const newFiles = await step?.run("createOrUpdateFiles", async () => {
            try{
              const updatedFiles = network.state.data.files || {};
              const sandbox = await getSandbox(sandboxId);
              for (const file of files){
                await sandbox.files.write(file.path, file.content);
                updatedFiles[file.path] = file.content;
              }

              return updatedFiles
            }catch (e) {
              return "Error: " + e;
            }
          });
          if(typeof newFiles === "object"){
            network.state.data.files = newFiles;
          }
        }
      }),
      createTool({
        name: "readFiles",
        description: "Read files from the sandbox",
        parameters: z.object({
          files: z.array(z.string()),
        }),
        handler: async ({ files }, { step }) => {
          return await step?.run("readFiles", async () => {
            try {
              const sandbox = await getSandbox(sandboxId);
              const contents = [];
              for (const file of files) {
                const content = await sandbox.files.read(file);
                contents.push({ path: file, content });
              }
              return JSON.stringify(contents);
            } catch (e){
              return "Error: " + e;
            }
          })
        },
      }),
    ],
    lifecycle: {
      onResponse: async ({ result, network }) => {
        const lastAssistantMessageText = 
          lastAssistantTextMessageContent(result);

        if (lastAssistantMessageText && network) {
          if (lastAssistantMessageText.includes("<task_summary>")) {
            network.state.data.summary = lastAssistantMessageText;
          }
        }

        return result;
      },
    },
  });

    const network = createNetwork<AgentState>({
      name: "coding-agent-network",
      agents: [codeAgent],
      maxIter: selectedMode === "TAILOR" ? TAILOR_NETWORK_MAX_ITER : DEFAULT_NETWORK_MAX_ITER,
      defaultState: state,
      router: async ({ network }) => {
        const summary = network.state.data.summary;

        if (summary){
          return;
        }

        return codeAgent;
      },
    });

    const messageInput =
      selectedMode === "TAILOR"
        ? [
            `<JSON_CONFIG>`,
            tailorJsonConfig ?? "",
            `</JSON_CONFIG>`,
            "",
            `<FIGMA_SCREENSHOT>`,
            tailorVisualReferenceBlock,
            `</FIGMA_SCREENSHOT>`,
            "",
            `User request: ${event.data.value ?? ""}`,
          ]
            .filter(Boolean)
            .join("\n")
            .trim()
        : formatMessageWithAttachments(
            event.data.value,
            event.data.attachments ?? [],
          );

    const visionResult = await step.run("analyze-design-references", async () => {
      return await analyzeDesignReferences({
        userPrompt: event.data.value,
        attachments,
        mode: selectedMode,
      });
    });

    const visionAnalysis = visionResult.analysis;
    const visionBrief = buildVisionBrief(visionAnalysis);
    const hasImageAttachment = attachments.some((attachment) => attachment.type === "IMAGE");
    if (selectedMode === "CLONE" && hasImageAttachment && !hasSufficientVisionDetail(visionAnalysis)) {
      await step.run("save-clone-vision-error", async () => {
        const reasonLine = visionResult.reason ? ` Details: ${visionResult.reason}` : "";
        return await prisma.message.create({
          data: {
            projectId: event.data.projectId,
            content:
              `I couldn't extract enough visual detail for a faithful clone. Please retry with a clearer, higher-resolution screenshot.${reasonLine}`,
            role: "ASSISTANT",
            type: "ERROR",
          },
        });
      });

      return {
        url: "",
        title: "Fragment",
        files: {},
        summary: "",
      };
    }

    const modeBrief =
      selectedMode === "CLONE"
        ? [
            "Execution mode: CLONE",
            requestedMode
              ? "- Clone mode was selected explicitly by the user."
              : "- Clone mode was auto-detected from visual references and clone-style prompt wording.",
            "- Strictly mirror the reference layout and visual language.",
            "- Do not produce generic SaaS templates or unrelated sections.",
          ].join("\n")
        : "";

    const enrichedMessageInput = [
      messageInput,
      modeBrief,
      visionBrief,
      visionBrief
        ? [
            "Strict requirements:",
            "- Treat the Vision Design Brief as the visual source of truth.",
            "- Prioritize visual fidelity over adding extra features.",
            "- Keep layout hierarchy, spacing rhythm, typography scale, and color usage aligned with the brief.",
          ].join("\n")
        : "",
    ]
      .filter(Boolean)
      .join("\n\n")
      .trim();

    let result: Awaited<ReturnType<typeof network.run>>;
    try {
      result = await withTimeout(
        network.run(enrichedMessageInput, { state }),
        CODE_AGENT_RUN_TIMEOUT_MS,
        `Code generation timed out after ${Math.round(CODE_AGENT_RUN_TIMEOUT_MS / 1000)} seconds.`,
      );
    } catch (error) {
      await step.run("save-network-timeout-error", async () => {
        const reason = error instanceof Error ? error.message : "Unknown runtime failure.";
        const modeLine = selectedMode === "TAILOR" ? "Tailor mode is strict and may need smaller JSON batches." : "";

        return await prisma.message.create({
          data: {
            projectId: event.data.projectId,
            content: `The coding run failed before completion. ${reason}${modeLine ? ` ${modeLine}` : ""}`,
            role: "ASSISTANT",
            type: "ERROR",
          },
        });
      });

      return {
        url: "",
        title: "Fragment",
        files: {},
        summary: "",
      };
    }

    const fragmentTitleGenerator = createAgent({
      name: "fragment-title-generator",
      description: "A fragment title generator",
      system: FRAGMENT_TITLE_PROMPT,
      model: openai({
        model: "gpt-5-nano"
      }),
    });

    const responseGenerator = createAgent({
      name: "response-generator",
      description: "A response generator",
      system: RESPONSE_PROMPT,
      model: openai({
        model: "gpt-5-nano"
      }),
    });

    const { output: fragmentTitleOutput } = await fragmentTitleGenerator.run(result.state.data.summary);
    const { output: responseOutput } = await responseGenerator.run(result.state.data.summary);

    const generateFragmentTitle = () => {
      if (fragmentTitleOutput[0].type !== "text") {
        return "Fragment";
      }

      if (Array.isArray(fragmentTitleOutput[0].content)) {
        return fragmentTitleOutput[0].content.map((txt) => txt).join("")
      } else {
        return fragmentTitleOutput[0].content;
      }
    };

    const generateResponse = () => {
      if (responseOutput[0].type !== "text") {
        return "Here you go";
      }

      if (Array.isArray(responseOutput[0].content)) {
        return responseOutput[0].content.map((txt) => txt).join("")
      } else {
        return responseOutput[0].content;
      }
    };

    const isError = 
      !result.state.data.summary ||
      Object.keys(result.state.data.files || {}).length === 0;

    const sandboxUrl = await step.run("get-sandbox-url", async () => {
      const sandbox = await getSandbox(sandboxId);
      const host = sandbox.getHost(3000);
      return `https://${host}`;
    });

    await step.run("save-result", async () => {

      if (isError) {
        return await prisma.message.create({
          data: {
            projectId: event.data.projectId,
            content: "Something went wrong. Please try again.",
            role: "ASSISTANT",
            type: "ERROR",
          },
        });
      }

      return await prisma.message.create({
        data: {
          projectId: event.data.projectId,
          content: generateResponse(),
          role: "ASSISTANT",
          type: "RESULT",
          fragment: {
            create: {
              sandboxUrl: sandboxUrl,
              title: generateFragmentTitle(),
              files: result.state.data.files,
            },
          },
        },
      })
    });

    return {
      url: sandboxUrl,
      title: "Fragment",
      files: result.state.data.files,
      summary: result.state.data.summary,
    };
  },
);
