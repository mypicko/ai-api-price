// 快跑API /api/pricing 按最低倍率分组计价，并以平台自定义结算系数折算人民币。
import { z } from "zod";
import { PipelineError } from "../core/errors";
import {
  cheapestGroup,
  isMediaModel,
  isTextEndpoint,
  textPrices,
  vendorHintForRow,
  vendorSchema,
} from "./newapi-market";
import { resellerModelName } from "./reseller-model";
import type { Source, SourceItem } from "./types";

const id = "kuaipao";
const origin = "https://kuaipao.ai";
const sourceUrl = origin + "/pricing";

const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({
    quota_display_type: z.literal("CUSTOM"),
    quota_per_unit: z.literal(500000),
    custom_currency_exchange_rate: z.number().positive(),
    display_in_currency: z.literal(true),
  }),
});
const catalog = z.object({
  success: z.literal(true),
  group_ratio: z.record(z.string(), z.number().nonnegative()),
  usable_group: z.record(z.string(), z.unknown()),
  vendors: z.array(vendorSchema).optional(),
  data: z.array(z.unknown()),
});
const model = z.object({
  model_name: z.string().min(1),
  quota_type: z.literal(0),
  billing_mode: z.string().nullish(),
  billing_expr: z.string().max(4096).nullish(),
  enable_groups: z.array(z.string()),
  supported_endpoint_types: z.array(z.string()),
  vendor_id: z.union([z.number(), z.string()]).nullish(),
  model_ratio: z.number().nullish(),
  completion_ratio: z.number().nullish(),
  cache_ratio: z.number().nullish(),
  create_cache_ratio: z.number().nullish(),
});

const round = (value: number) => Number(value.toFixed(10));

export function parseKuaiPao(pricing: unknown, status: unknown): SourceItem[] {
  const parsedCatalog = catalog.safeParse(pricing);
  const parsedStatus = statusSchema.safeParse(status);
  if (!parsedCatalog.success || !parsedStatus.success)
    throw new PipelineError("E2001", "快跑API 计价单位或接口结构变化", { sourceId: id });
  const { data, group_ratio, usable_group, vendors } = parsedCatalog.data;
  const settlement = parsedStatus.data.data.custom_currency_exchange_rate;
  const rows: SourceItem[] = [];

  for (const entry of data) {
    const result = model.safeParse(entry);
    if (!result.success) continue;
    const row = result.data;
    if (isMediaModel(row.model_name) || !isTextEndpoint(row.supported_endpoint_types)) continue;
    const vendorHint = vendorHintForRow(vendors, row.vendor_id, row.model_name);
    if (!vendorHint) continue;
    const cheapest = cheapestGroup(row.enable_groups, group_ratio, usable_group);
    if (!cheapest) continue;

    const tiered = row.billing_mode === "tiered_expr";
    if (!tiered && row.billing_mode) continue;
    const factor = cheapest.factor * settlement;
    const base = {
      platform: id,
      modelName: resellerModelName(row.model_name),
      vendorHint,
      currency: "CNY" as const,
      unit: "per_1m" as const,
      sourceUrl,
      notes: `快跑API 最低倍率分组「${cheapest.group}」×${cheapest.factor} × 结算系数 ${settlement}`,
    };

    if (tiered) {
      if (!row.billing_expr) continue;
      const rates = textPrices(row.billing_expr, factor);
      if (rates) rows.push({ ...base, ...rates });
      continue;
    }
    if (
      row.model_ratio == null ||
      row.completion_ratio == null ||
      row.model_ratio <= 0 ||
      row.completion_ratio <= 0
    )
      continue;
    const input = round(row.model_ratio * 2 * factor);
    rows.push({
      ...base,
      input,
      output: round(input * row.completion_ratio),
      cacheRead:
        row.cache_ratio != null && row.cache_ratio > 0 ? round(input * row.cache_ratio) : null,
      cacheWrite:
        row.create_cache_ratio != null && row.create_cache_ratio > 0
          ? round(input * row.create_cache_ratio)
          : null,
    });
  }

  if (!rows.length)
    throw new PipelineError("E2001", "快跑API 缺少可比文本报价", { sourceId: id });
  return rows;
}

export const kuaiPaoSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    const [pricing, status] = await Promise.all(
      ["pricing", "status"].map((p) =>
        ctx.http.getJson(origin + "/api/" + p, { timeoutMs: 30000 }),
      ),
    );
    return parseKuaiPao(pricing, status);
  },
};
