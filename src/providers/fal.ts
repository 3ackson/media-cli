export type SizePreset = "square" | "square_hd" | "landscape" | "portrait" | "wide";

export type DrawStyle = "sketch" | "lineart" | "watercolor" | "cartoon" | "diagram" | "none";

const SIZE_MAP: Record<SizePreset, string> = {
  square: "square",
  square_hd: "square_hd",
  landscape: "landscape_4_3",
  portrait: "portrait_4_3",
  wide: "landscape_16_9",
};

const STYLE_PROMPTS: Record<DrawStyle, (prompt: string) => string> = {
  sketch: (p) =>
    `Clean hand-drawn ink and pencil sketch of ${p}, crisp lines, minimal shading, isolated on a clean white background`,
  lineart: (p) =>
    `Minimalist black and white line art drawing of ${p}, clean uniform stroke weight, vector-style illustration on pure white background`,
  watercolor: (p) =>
    `Expressive ink and watercolor illustration of ${p}, light wash colors, clean white paper background`,
  cartoon: (p) =>
    `Clean flat editorial cartoon illustration of ${p}, clear outlines, simple color palette, white background`,
  diagram: (p) =>
    `Clean technical illustration of ${p}, crisp lines, clear proportions, uncluttered white background`,
  none: (p) => p,
};

export interface FalGenOptions {
  prompt: string;
  style?: DrawStyle;
  photo?: boolean;
  size?: SizePreset;
  steps?: number;
  format?: "png" | "jpeg";
  seed?: number;
}

export interface FalGenResult {
  url: string;
  width?: number;
  height?: number;
  contentType?: string;
}

export async function generateFalFluxSchnell(opts: FalGenOptions): Promise<FalGenResult> {
  const falKey = process.env.FAL_KEY;
  if (!falKey) {
    throw new Error(
      "FAL_KEY is not set. Export FAL_KEY=<your-fal-api-key> (get one at https://fal.ai/dashboard/keys)."
    );
  }

  const finalPrompt = opts.photo
    ? `Natural candid photograph of ${opts.prompt}, realistic lighting, sharp focus`
    : STYLE_PROMPTS[opts.style ?? "sketch"](opts.prompt);

  const imageSize = SIZE_MAP[opts.size ?? "square_hd"] ?? "square_hd";
  const body: Record<string, unknown> = {
    prompt: finalPrompt,
    image_size: imageSize,
    num_inference_steps: opts.steps ?? 4,
    num_images: 1,
    output_format: opts.format ?? "png",
    enable_safety_checker: true,
  };
  if (opts.seed !== undefined) {
    body.seed = opts.seed;
  }

  const res = await fetch("https://fal.run/fal-ai/flux/schnell", {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`fal.ai error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    images?: Array<{
      url: string;
      width?: number;
      height?: number;
      content_type?: string;
    }>;
  };

  const img = data.images?.[0];
  if (!img?.url) {
    throw new Error("fal.ai returned no images");
  }

  return {
    url: img.url,
    width: img.width,
    height: img.height,
    contentType: img.content_type,
  };
}
