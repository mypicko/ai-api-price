// APINebula /api/pricing 为 New API 变体：按页面最低可用分组倍率换算人民币展示价。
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
import type { Source, SourceItem } from "./types";

const id = "apinebula";
const origin = "https://apinebula.com";
const sourceUrl = origin + "/zh/pricing";

const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({
    quota_display_type: z.literal("CNY"),
    quota_per_unit: z.literal(500000),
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
  model_discount: z.number().nullish(),
});

const round = (value: number) => Number(value.toFixed(10));

export function parseApiNebula(pricing: unknown, status: unknown): SourceItem[] {
  const parsed = catalog.safeParse(pricing);
  if (!parsed.success || !statusSchema.safeParse(status).success)
    throw new PipelineError("E2001", "APINebula 计价单位或接口结构变化", { sourceId: id });
  const { data, group_ratio, usable_group, vendors } = parsed.data;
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
    const discount =
      tiered &&
      typeof row.model_discount === "number" &&
      row.model_discount > 0 &&
      row.model_discount <= 1
        ? row.model_discount
        : 1;
    const factor = cheapest.factor * discount;
    const notes =
      `APINebula 最低倍率分组「${cheapest.group}」×${cheapest.factor}` +
      (discount !== 1 ? `，页面折扣 ×${discount}` : "");
    const base = {
      platform: id,
      modelName: row.model_name,
      vendorHint,
      currency: "CNY" as const,
      unit: "per_1m" as const,
      sourceUrl,
      notes,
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
    throw new PipelineError("E2001", "APINebula 缺少可比文本报价", { sourceId: id });
  return rows;
}

export const apiNebulaSource: Source = {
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
    return parseApiNebula(pricing, status);
  },
};
