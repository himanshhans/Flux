import type { MessageAttachmentInput } from "@/modules/messages/shared";

const DEFAULT_VISION_MODEL = process.env.OPENAI_VISION_MODEL ?? "gpt-5.1-mini";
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

const parseVisionJson = (raw: string): VisionAnalysis | null => {
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!cleaned) {
    return null;
  }

  try {
    const parsed = JSON.parse(cleaned) as Partial<VisionAnalysis>;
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
  } catch {
    return null;
  }
};

const hasImageAttachments = (attachments: MessageAttachmentInput[]) => {
  return attachments.some((attachment) => attachment.type === "IMAGE");
};

const createVisionPrompt = (userPrompt: string) => {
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
    `User request: ${userPrompt || "No additional text prompt provided."}`,
  ].join("\n");
};

export const analyzeDesignReferences = async ({
  attachments,
  userPrompt,
}: {
  attachments: MessageAttachmentInput[];
  userPrompt: string;
}): Promise<VisionAnalysis | null> => {
  if (!process.env.OPENAI_API_KEY || !hasImageAttachments(attachments)) {
    return null;
  }

  const imageAttachments = attachments.filter((attachment) => attachment.type === "IMAGE");
  const content: Array<Record<string, unknown>> = [
    {
      type: "input_text",
      text: createVisionPrompt(userPrompt),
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
          model: DEFAULT_VISION_MODEL,
          input: [
            {
              role: "user",
              content,
            },
          ],
          max_output_tokens: 900,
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
      return parseVisionJson(rawText);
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
  return null;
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
