import type { RawOffering } from "@aipb/shared";
import { z } from "zod";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source } from "./types";

const id = "foyton";
const origin = "https://www.fytapi.com";
const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({ quota_display_type: z.literal("USD"), quota_per_unit: z.literal(500000) }),
});
const price = z.object({
  input: z.number().positive(),
  output: z.number().positive(),
  cache: z.number().nonnegative().optional(),
  create_cache: z.number().nonnegative().optional(),
  cache_write: z.number().nonnegative().optional(),
});
const model = z.object({
  model_name: z.string().min(1),
  kind: z.literal("chat"),
  quota_type: z.literal(0),
  enable_groups: z.array(z.string()),
  display: z.object({
    groups: z.object({ default: z.object({ final: price }) }).optional(),
    dynamic: z
      .object({
        time_dependent: z.literal(false),
        tiers: z.tuple([price.extend({ label: z.literal("standard") })]),
      })
      .optional(),
  }),
});
const catalog = z.object({ success: z.literal(true), data: z.array(z.unknown()) });

export function parseFoyton(pricing: unknown, status: unknown): RawOffering[] {
  const result = catalog.safeParse(pricing);
  if (!result.success || !statusSchema.safeParse(status).success)
    throw new PipelineError("E2001", "Foyton API 计价单位或接口结构变化", { sourceId: id });
  const rows: RawOffering[] = [];
  for (const entry of result.data.data) {
    const parsed = model.safeParse(entry);
    if (!parsed.success || !parsed.data.enable_groups.includes("default")) continue;
    const { model_name: modelName, display } = parsed.data;
    const vendorHint = inferVendorHint(modelName);
    // 模型广场的展示价已含折扣。只取默认分组或不随时间、上下文变化的唯一标准档。
    const rate = display.dynamic ? display.dynamic.tiers[0] : display.groups?.default.final;
    if (!vendorHint || !rate) continue;
    rows.push({
      modelName,
      vendorHint,
      platform: id,
      currency: "USD",
      unit: "per_1m",
      input: rate.input,
      output: rate.output,
      cacheRead: rate.cache ?? null,
      cacheWrite: rate.cache_write ?? rate.create_cache ?? null,
      sourceUrl: origin + "/models",
    });
  }
  if (!rows.length)
    throw new PipelineError("E2001", "Foyton API 无可比较的文本报价", { sourceId: id });
  return rows;
}

export const foytonSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    const [pricing, status] = await Promise.all(
      ["pricing", "status"].map((path) =>
        ctx.http.getJson(origin + "/api/" + path, { timeoutMs: 30000 }),
      ),
    );
    return parseFoyton(pricing, status);
  },
};
