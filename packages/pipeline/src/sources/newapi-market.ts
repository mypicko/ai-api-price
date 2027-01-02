/** New API 系中转平台共用的计费公式与筛选工具。 */
import { z } from "zod";
import { inferVendorHint } from "./reseller-model";

export const vendorSchema = z.object({
  id: z.union([z.number(), z.string()]),
  name: z.string(),
});

const VENDOR_HINTS: Readonly<Record<string, string>> = {
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
  xai: "x-ai",
  "x.ai": "x-ai",
  moonshot: "moonshot",
  "moonshot ai": "moonshot",
  deepseek: "deepseek",
  alibaba: "alibaba",
  阿里巴巴: "alibaba",
  阿里: "alibaba",
  tencent: "tencent",
  腾讯: "tencent",
  zhipu: "zhipu",
  "z.ai": "zhipu",
  智谱: "zhipu",
  minimax: "minimax",
  meta: "meta",
  mistral: "mistral",
  bytedance: "bytedance",
  字节跳动: "bytedance",
  baidu: "baidu",
  百度: "baidu",
  cohere: "cohere",
};

export function vendorHintByName(name: string | null | undefined): string | null {
  if (!name) return null;
  return VENDOR_HINTS[name.trim().toLowerCase()] ?? null;
}

export function vendorHintForRow(
  vendors: readonly { id: number | string; name: string }[] | undefined,
  vendorId: number | string | null | undefined,
  modelName: string,
): string | null {
  const vendor = vendors?.find((item) => String(item.id) === String(vendorId));
  return vendorHintByName(vendor?.name) ?? inferVendorHint(modelName);
}

export function cheapestGroup(
  enableGroups: readonly string[],
  groupRatio: Readonly<Record<string, number>>,
  usableGroup: Readonly<Record<string, unknown>>,
): { group: string; factor: number } | null {
  return (
    enableGroups
      .filter((g) => g !== "auto" && Object.hasOwn(usableGroup, g))
      .map((group) => ({ group, factor: groupRatio[group] ?? 0 }))
      .filter((row) => row.factor > 0)
      .sort((a, b) => a.factor - b.factor || a.group.localeCompare(b.group))[0] ?? null
  );
}

export function isTextEndpoint(types: readonly string[]): boolean {
  return (
    types.some((t) => ["openai", "anthropic", "gemini", "openai-response"].includes(t)) &&
    !types.includes("image-generation")
  );
}

const MEDIA_NAME =
  /(?:^|[-_/])(?:image|images|embedding|embed|audio|tts|speech|voice|video|realtime|omni|seedance|seed-audio|happywan|wan\d|muse-video|grok-imagine|magi|nano-banana|live|music|sora|veo|kling|seedream|seededit)(?:[-_/.]|$)|image-generation|midjourney|doubao-seedance|image|audio|video|voice|realtime|tts|embedding/i;

export function isMediaModel(modelName: string): boolean {
  return MEDIA_NAME.test(modelName);
}

function normalizeExpr(expr: string): string {
  return expr.replace(/\s+/g, " ").trim();
}

/** 只解析标准 `tier("name", p * N + c * N + ...)`，不执行上游表达式。 */
export function textRate(expr: string, factor: number) {
  const body = /^tier\("[^"]+", (.+)\)$/.exec(expr)?.[1];
  if (!body) return null;
  const prices = new Map<string, number>();
  for (const part of body.split(" + ")) {
    const m = /^(p|c|cr|cc|cc1h|cc12h) \* (\d+(?:\.\d+)?)$/.exec(part.trim());
    if (!m?.[1] || prices.has(m[1])) return null;
    prices.set(m[1], Number((Number(m[2]) * factor).toFixed(10)));
  }
  const input = prices.get("p"),
    output = prices.get("c");
  if (!input || !output) return null;
  return {
    input,
    output,
    cacheRead: prices.get("cr") ?? null,
    cacheWrite: prices.get("cc") ?? null,
  };
}

/** 支持普通表达式和上下文长度两档表达式，返回主档价格并附带阶梯。 */
export function textPrices(expr: string, factor: number) {
  const normalized = normalizeExpr(expr);
  const split = /^len (<|<=) ([\d,]+) \? (.+?) : (.+)$/.exec(normalized);
  if (!split) return textRate(normalized, factor);
  const limit = Number((split[2] ?? "").replace(/,/g, ""));
  // 计算器按左闭右开区间选档。
  const threshold = limit + (split[1] === "<=" ? 1 : 0);
  const low = textRate(split[3] ?? "", factor),
    high = textRate(split[4] ?? "", factor);
  if (!low || !high || !Number.isSafeInteger(threshold) || threshold <= 0) return null;
  return {
    ...low,
    tiers: [
      { ...low, minInputTokens: 0, maxInputTokens: threshold },
      { ...high, minInputTokens: threshold, maxInputTokens: null },
    ],
  };
}
