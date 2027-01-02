// 青云 TOP API 国际站模型广场「标准 /1M」：只比较可明确换算的文本价格。
import type { RawOffering } from "@aipb/shared";
import { z } from "zod";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source } from "./types";

const id = "qingyuntop";
const origin = "https://top.qingyuntop.ai";
const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({
    quota_display_type: z.literal("CNY"),
    quota_per_unit: z.literal(500000),
    usd_exchange_rate: z.literal(1),
  }),
});
const pricingSchema = z.object({
  success: z.literal(true),
  group_ratio: z.record(z.string(), z.number().nonnegative()),
  data: z.array(z.unknown()),
});
const modelSchema = z.object({
  model_name: z.string().min(1),
  quota_type: z.literal(0),
  tags: z.string(),
  enable_groups: z.array(z.string()),
  supported_endpoint_types: z.array(z.string()),
  model_ratio: z.number().nonnegative(),
  completion_ratio: z.number().nonnegative(),
  cache_ratio: z.number().nonnegative().optional(),
  create_cache_ratio: z.number().nonnegative().optional(),
  billing_mode: z.string().optional(),
  billing_expr: z.string().optional(),
  // 2027-01 起接口不再返回该字段（缺省视为普通计价）；仅显式 false 时拒绝
  ordinary_pricing: z.boolean().optional(),
});

// 只匹配固定单价的单档表达式；拒绝执行远端代码或用旧倍率代替动态价格。
const flatTier =
  /^tier\("[\w-]+", p \* (\d+(?:\.\d+)?) \+ c \* (\d+(?:\.\d+)?)(?: \+ cr \* (\d+(?:\.\d+)?))?(?: \+ cc \* (\d+(?:\.\d+)?))?(?: \+ cc1h \* \d+(?:\.\d+)?)?\)$/;
function rates(m: z.infer<typeof modelSchema>) {
  if (m.billing_mode || m.billing_expr) {
    if (m.billing_mode !== "tiered_expr" || m.ordinary_pricing === false) return null;
    const match = flatTier.exec(m.billing_expr ?? "");
    if (!match) return null;
    return {
      input: Number(match[1]),
      output: Number(match[2]),
      read: match[3] ? Number(match[3]) : null,
      write: match[4] ? Number(match[4]) : null,
    };
  }
  const input = m.model_ratio * 2; // 每元 50 万额度，每个输入 token 消耗 model_ratio 额度
  return {
    input,
    output: input * m.completion_ratio,
    read: m.cache_ratio === undefined ? null : input * m.cache_ratio,
    write: m.create_cache_ratio === undefined ? null : input * m.create_cache_ratio,
  };
}

export function parseQingyuntop(pricing: unknown, status: unknown): RawOffering[] {
  const result = pricingSchema.safeParse(pricing);
  if (!result.success || !statusSchema.safeParse(status).success)
    throw new PipelineError("E2001", "青云 TOP API：计价单位或接口结构变化", { sourceId: id });
  const { group_ratio: ratios, data } = result.data;
  const rows = new Map<string, RawOffering>();
  for (const item of data) {
    const parsed = modelSchema.safeParse(item);
    if (!parsed.success) continue;
    const m = parsed.data;
    if (
      !/文本与对话|多模态理解|推理/.test(m.tags) ||
      /已弃用|待核实|图像生成|视频生成/.test(m.tags) ||
      /image|embedding|audio|video|live|tts|realtime/i.test(m.model_name) ||
      !m.supported_endpoint_types.some((t) =>
        ["openai", "anthropic", "gemini", "openai-response"].includes(t),
      )
    )
      continue;
    const vendorHint = inferVendorHint(m.model_name);
    const rate = rates(m);
    if (!vendorHint || !rate || rate.input <= 0 || rate.output <= 0) continue;
    const cheapest = m.enable_groups
      .map((group) => ({ group, multiplier: ratios[group] ?? 0 }))
      .filter(({ group, multiplier }) => group !== "auto" && group !== "按次计费" && multiplier > 0)
      .sort((a, b) => a.multiplier - b.multiplier)[0];
    if (!cheapest) continue;
    const { group, multiplier } = cheapest;
    const price = (value: number) => Number((value * multiplier).toFixed(10));
    const key = m.model_name.toLowerCase();
    const input = price(rate.input);
    if ((rows.get(key)?.input ?? Infinity) <= input) continue;
    rows.set(key, {
      vendorHint,
      modelName: m.model_name,
      platform: id,
      currency: "CNY",
      unit: "per_1m",
      input,
      output: price(rate.output),
      cacheRead: rate.read === null ? null : price(rate.read),
      cacheWrite: rate.write === null ? null : price(rate.write),
      sourceUrl: origin + "/pricing",
      notes: `青云国际站最低倍率分组「${group}」×${multiplier}，不向中国大陆提供服务`,
    });
  }
  if (!rows.size)
    throw new PipelineError("E2001", "青云 TOP API：没有可比文本报价", { sourceId: id });
  return [...rows.values()];
}

export const qingyuntopSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    const status = await ctx.http.getJson(origin + "/api/status", { timeoutMs: 20000 });
    const pricing = await ctx.http.getJson(origin + "/api/pricing", { timeoutMs: 30000 });
    return parseQingyuntop(pricing, status);
  },
};
