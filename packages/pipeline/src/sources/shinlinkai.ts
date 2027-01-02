// 玺芮算力公开模型目录接口，按页面展示的折后人民币价格采集。
import { z } from "zod";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source, SourceItem } from "./types";

const id = "shinlinkai";
const origin = "https://shinlinkai.com";
const sourceUrl = origin + "/api/pricing";

const price = z.union([z.string(), z.number()]);
const catalog = z.object({
  ok: z.literal(true),
  data: z.object({
    currency: z.literal("CNY"),
    models: z.record(
      z.string(),
      z.object({
        now_in: price,
        now_out: price,
        cache_read_now: price.nullish(),
        cache_write_now: price.nullish(),
        listed: z.boolean().optional(),
      }),
    ),
  }),
});

function numberValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseShinLinkAI(pricing: unknown): SourceItem[] {
  const parsed = catalog.safeParse(pricing);
  if (!parsed.success)
    throw new PipelineError("E2001", "玺芮算力报价接口结构或币种变化", { sourceId: id });
  const rows: SourceItem[] = [];
  for (const [modelName, entry] of Object.entries(parsed.data.data.models)) {
    if (entry.listed === false) continue;
    const input = numberValue(entry.now_in);
    const output = numberValue(entry.now_out);
    const cacheReadRaw = numberValue(entry.cache_read_now);
    const cacheWriteRaw = numberValue(entry.cache_write_now);
    if (!input || !output || cacheReadRaw === null || cacheWriteRaw === null) continue;
    const vendorHint = inferVendorHint(modelName);
    if (!vendorHint) continue;
    rows.push({
      platform: id,
      modelName,
      vendorHint,
      input,
      output,
      cacheRead: cacheReadRaw > 0 ? cacheReadRaw : null,
      cacheWrite: cacheWriteRaw > 0 ? cacheWriteRaw : null,
      currency: "CNY",
      unit: "per_1m",
      sourceUrl,
      notes: "玺芮算力公开报价（页面展示现价）",
    });
  }
  if (!rows.length)
    throw new PipelineError("E2001", "玺芮算力缺少可比文本报价", { sourceId: id });
  return rows;
}

export const shinLinkAISource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    const pricing = await ctx.http.getJson(sourceUrl, { timeoutMs: 30000 });
    return parseShinLinkAI(pricing);
  },
};
