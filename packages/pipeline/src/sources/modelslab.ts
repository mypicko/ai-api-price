// ModelsLab LLM 模型目录 feed，按 1M tokens 美元公开价采集。
import { z } from "zod";
import { PipelineError } from "../core/errors";
import { inferVendorHint, resellerModelName } from "./reseller-model";
import type { Source, SourceItem } from "./types";

const id = "modelslab";
const origin = "https://modelslab.com";
const sourceUrl = origin + "/models-feed?category=llm&per_page=500";

const PROVIDER_VENDORS: Readonly<Record<string, string>> = {
  openai: "openai",
  anthropic: "anthropic",
  google: "google",
  google_deepmind: "google",
  deepseek: "deepseek",
  meta: "meta",
  qwen: "alibaba",
  alibaba_cloud: "alibaba",
  mistral_ai: "mistral",
  x_ai: "x-ai",
};

const feed = z.object({
  models: z.array(
    z.object({
      model_id: z.string().min(1),
      base_model: z.string().min(1).nullish(),
      provider: z.string().min(1).nullish(),
      pricing: z.object({
        currency: z.string(),
        unit: z.string(),
        price_type: z.string().optional(),
        token_prices: z
          .object({
            input: z.string(),
            output: z.string(),
          })
          .nullable(),
      }),
    }),
  ),
});

function priceValue(raw: string): number | null {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseModelsLab(payload: unknown): SourceItem[] {
  const parsed = feed.safeParse(payload);
  if (!parsed.success)
    throw new PipelineError("E2001", "ModelsLab LLM 目录结构变化", { sourceId: id });
  const rows: SourceItem[] = [];
  for (const model of parsed.data.models) {
    const pricing = model.pricing;
    const tokenPrices = pricing.token_prices;
    if (
      !tokenPrices ||
      pricing.currency !== "USD" ||
      pricing.unit !== "1M tokens" ||
      (pricing.price_type && pricing.price_type !== "per_million_tokens")
    )
      continue;
    const input = priceValue(tokenPrices.input);
    const output = priceValue(tokenPrices.output);
    if (!input || !output) continue;
    const path = model.base_model ?? model.model_id;
    const vendorHint =
      inferVendorHint(path) ??
      (model.provider ? PROVIDER_VENDORS[model.provider.toLowerCase()] : undefined);
    if (!vendorHint) continue;
    rows.push({
      platform: id,
      modelName: resellerModelName(path),
      vendorHint,
      input,
      output,
      cacheRead: null,
      cacheWrite: null,
      currency: "USD",
      unit: "per_1m",
      sourceUrl,
      notes: "ModelsLab LLM 目录公开价（1M tokens）",
    });
  }
  if (!rows.length)
    throw new PipelineError("E2001", "ModelsLab 缺少可比文本报价", { sourceId: id });
  return rows;
}

export const modelsLabSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    const payload = await ctx.http.getJson(sourceUrl, { timeoutMs: 45000 });
    return parseModelsLab(payload);
  },
};
