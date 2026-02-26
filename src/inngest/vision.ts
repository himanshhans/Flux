import type { MessageAttachmentInput } from "@/modules/messages/shared";
import type { AgentMode } from "@/modules/messages/shared";

const DEFAULT_VISION_MODEL = process.env.OPENAI_VISION_MODEL ?? "gpt-5.1-mini";
const DEFAULT_CLONE_VISION_MODEL =
  process.env.OPENAI_VISION_CLONE_MODEL ?? process.env.OPENAI_VISION_MODEL ?? "gpt-5.1";
const DEFAULT_VISION_REPAIR_MODEL =
  process.env.OPENAI_VISION_REPAIR_MODEL ?? process.env.OPENAI_VISION_MODEL ?? "gpt-5.1-mini";
const VISION_MAX_RETRIES = 3;

export interface VisionAnalysis {
  summary: string;
  reconstructionGoals: string[];
  pageStructure: string[];
  layout: string[];
  components: string[];
  textContent: string[];
  styleTokens: {
    colors: string[];
    typography: string[];
    spacing: string[];
    radii: string[];
    shadows: string[];
  };
  interactions: string[];
  responsiveNotes: string[];
  implementationRisks: string[];
}

export interface VisionAnalysisResult {
  analysis: VisionAnalysis | null;
  status: "ok" | "skipped" | "failed";
  reason?: string;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const extractResponseText = (payload: unknown): string => {
  if (!payload || typeof payload !== "object") {
    return "";
  }

  const response = payload as {
    output_text?: unknown;
    output?: Array<{
      content?: Array<{
        type?: string;
        text?: string;
      }>;
    }>;
  };

  if (typeof response.output_text === "string") {
    return response.output_text;
  }

  const blocks = response.output ?? [];
  const pieces: string[] = [];
  for (const block of blocks) {
    for (const item of block.content ?? []) {
      if (item.type === "output_text" && typeof item.text === "string") {
        pieces.push(item.text);
      }
    }
  }

  return pieces.join("\n").trim();
};

const coerceVisionAnalysis = (parsed: Partial<VisionAnalysis>): VisionAnalysis => {
  return {
    summary: parsed.summary ?? "",
    reconstructionGoals: parsed.reconstructionGoals ?? [],
    pageStructure: parsed.pageStructure ?? [],
    layout: parsed.layout ?? [],
    components: parsed.components ?? [],
    textContent: parsed.textContent ?? [],
    styleTokens: {
      colors: parsed.styleTokens?.colors ?? [],
      typography: parsed.styleTokens?.typography ?? [],
      spacing: parsed.styleTokens?.spacing ?? [],
      radii: parsed.styleTokens?.radii ?? [],
      shadows: parsed.styleTokens?.shadows ?? [],
    },
    interactions: parsed.interactions ?? [],
    responsiveNotes: parsed.responsiveNotes ?? [],
    implementationRisks: parsed.implementationRisks ?? [],
  };
};

const parseVisionJson = (raw: string): VisionAnalysis | null => {
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!cleaned) {
    return null;
  }

  const candidates = [cleaned];
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    candidates.push(cleaned.slice(start, end + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Partial<VisionAnalysis>;
      return coerceVisionAnalysis(parsed);
    } catch {
      continue;
    }
  }

  return null;
};

const createVisionRepairPrompt = (raw: string) => {
  return [
    "You are a JSON repair utility.",
    "Convert the input into valid JSON with this exact shape and no extra keys:",
    "{",
    '  "summary": "string",',
    '  "reconstructionGoals": ["string"],',
    '  "pageStructure": ["string"],',
    '  "layout": ["string"],',
    '  "components": ["string"],',
    '  "textContent": ["string"],',
    '  "styleTokens": {',
    '    "colors": ["string"],',
    '    "typography": ["string"],',
    '    "spacing": ["string"],',
    '    "radii": ["string"],',
    '    "shadows": ["string"]',
    "  },",
    '  "interactions": ["string"],',
    '  "responsiveNotes": ["string"],',
    '  "implementationRisks": ["string"]',
    "}",
    "Rules:",
    "- Return JSON only. No markdown.",
    "- If data is missing or truncated, keep best-known values and use empty arrays where needed.",
    "- Keep entries concise.",
    "Input:",
    raw,
  ].join("\n");
};

const repairVisionJson = async ({
  apiKey,
  raw,
}: {
  apiKey: string;
  raw: string;
}): Promise<VisionAnalysis | null> => {
  if (!raw.trim()) {
    return null;
  }

  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: DEFAULT_VISION_REPAIR_MODEL,
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: createVisionRepairPrompt(raw),
              },
            ],
          },
        ],
        max_output_tokens: 1200,
      }),
    });

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as unknown;
    const repairedRaw = extractResponseText(payload);
    return parseVisionJson(repairedRaw);
  } catch {
    return null;
  }
};

const hasImageAttachments = (attachments: MessageAttachmentInput[]) => {
  return attachments.some((attachment) => attachment.type === "IMAGE");
};

const createVisionPrompt = (userPrompt: string, mode: AgentMode) => {
  const fidelityRules =
    mode === "CLONE"
      ? [
          "- In clone mode, do not reinterpret the design theme. Preserve the original visual identity.",
          "- Capture exact visible text verbatim wherever legible (headline, nav items, CTA labels).",
          "- If text is unreadable, mark it as unreadable instead of inventing new branded copy.",
          "- Include top-to-bottom section boundaries so layout can be reconstructed one-to-one.",
        ]
      : [];

  return [
    "Analyze these reference images for precise UI reconstruction in Next.js + Tailwind.",
    "Output strict JSON only (no markdown) with this shape:",
    "{",
    '  "summary": "string",',
    '  "reconstructionGoals": ["string"],',
    '  "pageStructure": ["string"],',
    '  "layout": ["string"],',
    '  "components": ["string"],',
    '  "textContent": ["string"],',
    '  "styleTokens": {',
    '    "colors": ["string"],',
    '    "typography": ["string"],',
    '    "spacing": ["string"],',
    '    "radii": ["string"],',
    '    "shadows": ["string"]',
    "  },",
    '  "interactions": ["string"],',
    '  "responsiveNotes": ["string"],',
    '  "implementationRisks": ["string"]',
    "}",
    "Rules:",
    "- Provide concrete values (hex colors, font sizes/weights, spacing, radius, shadows) whenever inferable.",
    "- Describe hierarchy from top to bottom and left to right.",
    "- Include all visible text snippets that should appear in the UI.",
    "- If uncertain, mark as approximate explicitly.",
    "- Prioritize what must be matched for high visual similarity.",
    "- Keep response concise enough to remain valid complete JSON; avoid long prose.",
    "- Use short bullet-like phrases and keep each list to at most 8 items.",
    ...fidelityRules,
    `User request: ${userPrompt || "No additional text prompt provided."}`,
  ].join("\n");
};

export const analyzeDesignReferences = async ({
  attachments,
  userPrompt,
  mode = "STANDARD",
}: {
  attachments: MessageAttachmentInput[];
  userPrompt: string;
  mode?: AgentMode;
}): Promise<VisionAnalysisResult> => {
  if (!process.env.OPENAI_API_KEY || !hasImageAttachments(attachments)) {
    if (!process.env.OPENAI_API_KEY) {
      return {
        analysis: null,
        status: "skipped",
        reason: "OPENAI_API_KEY is missing in the Inngest runtime.",
      };
    }

    return {
      analysis: null,
      status: "skipped",
      reason: "No IMAGE attachment found for vision analysis.",
    };
  }

  const model = mode === "CLONE" ? DEFAULT_CLONE_VISION_MODEL : DEFAULT_VISION_MODEL;
  const maxOutputTokens = mode === "CLONE" ? 2200 : 1000;

  const imageAttachments = attachments.filter((attachment) => attachment.type === "IMAGE");
  const content: Array<Record<string, unknown>> = [
    {
      type: "input_text",
      text: createVisionPrompt(userPrompt, mode),
    },
    ...imageAttachments.map((attachment) => ({
      type: "input_image",
      image_url: attachment.url,
      detail: "high",
    })),
  ];

  let lastError: unknown;
  for (let attempt = 1; attempt <= VISION_MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          input: [
            {
              role: "user",
              content,
            },
          ],
          max_output_tokens: maxOutputTokens,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        const isRetriable = response.status === 429 || response.status >= 500;
        if (isRetriable && attempt < VISION_MAX_RETRIES) {
          await wait(250 * 2 ** attempt);
          continue;
        }

        throw new Error(`Vision request failed (${response.status}): ${errorText}`);
      }

      const payload = (await response.json()) as unknown;
      const rawText = extractResponseText(payload);
      const analysis = parseVisionJson(rawText);

      if (analysis) {
        return {
          analysis,
          status: "ok",
        };
      }

      const repaired = await repairVisionJson({
        apiKey: process.env.OPENAI_API_KEY,
        raw: rawText,
      });

      if (repaired) {
        return {
          analysis: repaired,
          status: "ok",
        };
      }

      lastError = new Error(
        `Vision response could not be parsed as JSON. Raw output starts with: ${rawText.slice(0, 200)}`,
      );
      if (attempt < VISION_MAX_RETRIES) {
        await wait(250 * 2 ** attempt);
        continue;
      }
    } catch (error) {
      lastError = error;
      if (attempt < VISION_MAX_RETRIES) {
        await wait(250 * 2 ** attempt);
        continue;
      }
    }
  }

  if (lastError) {
    console.error("Vision analysis failed:", lastError);
  }
  return {
    analysis: null,
    status: "failed",
    reason: lastError instanceof Error ? lastError.message : "Unknown vision error.",
  };
};

const formatList = (title: string, values: string[]) => {
  if (values.length === 0) {
    return "";
  }

  return `${title}\n${values.map((value) => `- ${value}`).join("\n")}`;
};

export const buildVisionBrief = (analysis: VisionAnalysis | null): string => {
  if (!analysis) {
    return "";
  }

  const sections = [
    "Design Fidelity Contract",
    "Use this as highest-priority implementation guidance. Match visual structure, spacing, and style closely.",
    `Summary\n${analysis.summary}`,
    formatList("Reconstruction Goals", analysis.reconstructionGoals),
    formatList("Page Structure", analysis.pageStructure),
    formatList("Layout", analysis.layout),
    formatList("Components", analysis.components),
    formatList("Required Text Content", analysis.textContent),
    formatList("Colors", analysis.styleTokens.colors),
    formatList("Typography", analysis.styleTokens.typography),
    formatList("Spacing", analysis.styleTokens.spacing),
    formatList("Radii", analysis.styleTokens.radii),
    formatList("Shadows", analysis.styleTokens.shadows),
    formatList("Interactions", analysis.interactions),
    formatList("Responsive Notes", analysis.responsiveNotes),
    formatList("Implementation Risks", analysis.implementationRisks),
  ].filter(Boolean);

  return `\n\nVision Design Brief\n${sections.join("\n\n")}`.trim();
};
