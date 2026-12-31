// 88API 模型广场按最低可用分组展示。只识别可完整匹配的计费公式，不执行上游表达式。
import { z } from "zod";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source, SourceItem } from "./types";

const id = "88api";
const origin = "https://88api.net";
const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({
    quota_display_type: z.literal("CNY"),
    quota_per_unit: z.literal(500000),
    usd_exchange_rate: z.literal(1),
  }),
});
const catalog = z.object({
  success: z.literal(true),
  group_ratio: z.record(z.string(), z.number().nonnegative()),
  usable_group: z.record(z.string(), z.string()),
  data: z.array(z.unknown()),
});
const model = z.object({
  model_name: z.string().min(1),
  quota_type: z.literal(0),
  billing_mode: z.literal("tiered_expr"),
  billing_expr: z.string().max(4096),
  enable_groups: z.array(z.string()),
  supported_endpoint_types: z.array(z.string()),
});

function textRate(expr: string, factor: number) {
  const body = /^tier\("[^"]+", (.+)\)$/.exec(expr)?.[1];
  if (!body) return null;
  const prices = new Map<string, number>();
  for (const part of body.split(" + ")) {
    const m = /^(p|c|cr|cc|cc1h|cc12h) \* (\d+(?:\.\d+)?)$/.exec(part);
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

function textPrices(expr: string, factor: number) {
  const split = /^len (<|<=) (\d+) \? (.+?) : (.+)$/.exec(expr);
  if (!split) return textRate(expr, factor);
  // 计算器按左闭右开区间选档。
  const threshold = Number(split[2]) + (split[1] === "<=" ? 1 : 0);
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

// 仅支持按输出秒数计费，排除参考视频时长、音轨等附加计费项。
function videoRates(expr: string, factor: number) {
  const tiers: { label: string; output: number }[] = [];
  let rest = expr;
  for (let i = 0; i < 12; i++) {
    const branch = /^u\("resolution"\) == "(\w+)" \? /.exec(rest);
    if (branch) rest = rest.slice(branch[0].length);
    const tier = /^tier\("(\w+)", u\("seconds"\) \* (\d+(?:\.\d+)?)\)/.exec(rest);
    if (
      !tier?.[1] ||
      Number(tier[2]) <= 0 ||
      (branch && branch[1]?.toLowerCase() !== tier[1].toLowerCase())
    )
      return null;
    tiers.push({ label: tier[1], output: Number((Number(tier[2]) * factor).toFixed(10)) });
    rest = rest.slice(tier[0].length);
    if (!branch) return rest === "" ? tiers : null;
    if (!rest.startsWith(" : ")) return null;
    rest = rest.slice(3);
    if (rest.startsWith("(") && rest.endsWith(")")) rest = rest.slice(1, -1);
  }
  return null;
}

export function parse88Api(pricing: unknown, status: unknown): SourceItem[] {
  const parsed = catalog.safeParse(pricing);
  if (!parsed.success || !statusSchema.safeParse(status).success)
    throw new PipelineError("E2001", "88API 计价单位或接口结构变化", { sourceId: id });
  const { data, group_ratio, usable_group } = parsed.data;
  const rows: SourceItem[] = [];
  for (const entry of data) {
    const result = model.safeParse(entry);
    if (!result.success) continue;
    const {
      model_name: modelName,
      enable_groups,
      billing_expr: expr,
      supported_endpoint_types: types,
    } = result.data;
    const vendorHint = modelName.startsWith("kling-") ? "kling" : inferVendorHint(modelName);
    const cheapest = enable_groups
      .filter((g) => g !== "auto" && Object.hasOwn(usable_group, g))
      .map((group) => ({ group, factor: group_ratio[group] ?? 0 }))
      .filter((r) => r.factor > 0)
      .sort((a, b) => a.factor - b.factor || a.group.localeCompare(b.group))[0];
    if (!cheapest || !vendorHint) continue;
    const { group, factor } = cheapest;
    const base = {
      modelName,
      vendorHint,
      currency: "CNY" as const,
      sourceUrl: origin + "/pricing",
      notes: `88API 最低倍率分组「${group}」×${factor}`,
    };
    const image =
      /^tier\("image", fixed\((\d+(?:\.\d+)?)\)\) \* image_count$/.exec(expr) ??
      /^tier\("[^"]+", u\("image_count"\) \* (\d+(?:\.\d+)?)\)$/.exec(expr);
    if (image && Number(image[1]) > 0) {
      rows.push({
        ...base,
        media: { kind: "image", unit: "per_image" },
        input: null,
        output: Number((Number(image[1]) * factor).toFixed(10)),
      });
    } else if (types.includes("openai-video")) {
      const tiers = videoRates(expr, factor);
      if (tiers)
        rows.push({
          ...base,
          media: { kind: "video", unit: "per_second" },
          input: null,
          output: Math.min(...tiers.map((t) => t.output)),
          tiers,
        });
    } else if (
      types.some((t) => ["openai", "anthropic", "gemini", "openai-response"].includes(t)) &&
      !types.includes("image-generation")
    ) {
      const rates = textPrices(expr, factor);
      if (rates) rows.push({ ...base, ...rates, unit: "per_1m" });
    }
  }
  if (!rows.some((r) => "unit" in r))
    throw new PipelineError("E2001", "88API 缺少可比文本报价", { sourceId: id });
  return rows;
}

export const api88Source: Source = {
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
    return parse88Api(pricing, status);
  },
};
