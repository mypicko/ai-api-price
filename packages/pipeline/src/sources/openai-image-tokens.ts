/**
 * gpt-image-2.x 只公布图像输出的 token 单价（LiteLLM 的 output_cost_per_image_token）。
 * 每张图消耗多少输出 token，按 OpenAI 官方「图像生成」指南里计算器的公式算
 * （developers.openai.com/api/docs/guides/image-generation#计算成本，组件 GptImageTokenCalculator，
 * 2026-12-06 抓取；页面默认 gpt-image-2.6 low 1024x1024 = 824 tokens，与本实现一致）：
 *
 *   长边档数 o = 质量基数；短边档数 l = o / 宽高比（取整，x.5 时取偶数）
 *   tokens = ceil(o × l × (2e6 + 宽 × 高) / 4e6)
 *   gpt-image-2.6 再乘质量系数并向上取整
 *
 * 公式只覆盖官方计算器列出的三个系列；其他型号返回 null，不猜。
 */
import { roundSig, type MediaTier } from "@aipb/shared";

export type GptImageFamily = "gpt-image-2" | "gpt-image-2.5" | "gpt-image-2.6";
export type GptImageQuality = "low" | "medium" | "high" | "xhigh" | "max";

const SUNBURST_FLARE_BASE: Readonly<Record<GptImageQuality, number>> = {
  low: 16,
  medium: 24,
  high: 48,
  xhigh: 64,
  max: 96,
};

/** 质量 → 长边档数；gpt-image-2 只有三档 */
const QUALITY_BASE: Readonly<Record<GptImageFamily, Partial<Record<GptImageQuality, number>>>> = {
  "gpt-image-2": { low: 16, medium: 48, high: 96 },
  "gpt-image-2.5": SUNBURST_FLARE_BASE,
  "gpt-image-2.6": SUNBURST_FLARE_BASE,
};

/** 只有 gpt-image-2.6 乘这个系数 */
const GPT_IMAGE_26_MULTIPLIER: Readonly<Record<GptImageQuality, number>> = {
  low: 4.2,
  medium: 3.3,
  high: 1,
  xhigh: 1,
  max: 1,
};

const QUALITY_ORDER: readonly GptImageQuality[] = ["low", "medium", "high", "xhigh", "max"];

/** 指南推荐的三个常用尺寸（正方形、竖图、横图） */
export const GPT_IMAGE_SIZES: readonly (readonly [number, number])[] = [
  [1024, 1024],
  [1024, 1536],
  [1536, 1024],
];

const FAMILY = /^gpt-image-(2(?:\.[56])?)(?:-|$)/i;

/** "gpt-image-2.6-sunburst" → "gpt-image-2.6"；"gpt-image-2-2026-04-21" → "gpt-image-2" */
export function gptImageFamily(modelName: string): GptImageFamily | null {
  const version = FAMILY.exec(modelName)?.[1];
  return version === undefined ? null : (`gpt-image-${version}` as GptImageFamily);
}

/** 四舍五入，正好 x.5 时取偶数 */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  return value - floor === 0.5 ? floor + (floor % 2) : Math.round(value);
}

export interface GptImageRequest {
  readonly family: GptImageFamily;
  readonly quality: GptImageQuality;
  readonly width: number;
  readonly height: number;
}

/** 单张图的输出 token 数 */
export function gptImageOutputTokens({ family, quality, width, height }: GptImageRequest): number {
  const longSide = QUALITY_BASE[family][quality];
  if (longSide === undefined) throw new Error(`${family} 不支持质量 ${quality}`);
  const ratio = Math.max(width, height) / Math.min(width, height);
  const shortSide = roundHalfEven(longSide / ratio);
  const tokens = Math.ceil((longSide * shortSide * (2e6 + width * height)) / 4e6);
  return family === "gpt-image-2.6" ? Math.ceil(tokens * GPT_IMAGE_26_MULTIPLIER[quality]) : tokens;
}

/** 质量 × 常用尺寸的每张价，按价格升序（同价按标签） */
export function gptImageTiers(family: GptImageFamily, outputCostPerToken: number): MediaTier[] {
  const qualities = QUALITY_ORDER.filter((q) => QUALITY_BASE[family][q] !== undefined);
  return qualities
    .flatMap((quality) =>
      GPT_IMAGE_SIZES.map(([width, height]) => ({
        label: `${quality} ${width}x${height}`,
        output: roundSig(
          gptImageOutputTokens({ family, quality, width, height }) * outputCostPerToken,
        ),
      })),
    )
    .toSorted((a, b) => a.output - b.output || a.label.localeCompare(b.label));
}

export const GPT_IMAGE_TOKEN_NOTE =
  "按 OpenAI 官方计算器的每张输出 token 数 × 图像输出 token 单价换算，不含文本和参考图输入 token";
