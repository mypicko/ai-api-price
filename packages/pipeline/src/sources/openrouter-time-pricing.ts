/**
 * OpenRouter 分时段价（pricing.overrides）→ 标准价。
 * - 顶层 prompt/completion 是「请求那一刻」生效的价格，会随抓取时间在高峰价和空闲价之间跳；
 *   overrides 里有全天各时段的价格，所以标准价固定取最贵的时段（高峰），与 deepseek、qianfan 等官方源口径一致
 * - overrides 也用来表示长输入加价（min_prompt_tokens），那不是分时段，这里忽略
 * 最后核对：2026-12-23（DeepSeek 高峰为北京时间工作日 9～12 点、14～18 点，其余半价）
 */
import { blendedPrice, roundSig } from "@aipb/shared";
import { z } from "zod";

/** 2026-12-23 之前写入的旧备注：当时存的是抓取那一刻的价格 */
export const LEGACY_TIME_PRICING_NOTE = "分时段计价";
const PEAK_NOTE_PREFIX = "分时段计价，表中为高峰时段价格";

const PriceString = z.union([z.string(), z.number()]).optional().nullable();
export const PricingSchema = z
  .object({
    prompt: PriceString,
    completion: PriceString,
    input_cache_read: PriceString,
    input_cache_write: PriceString,
    overrides: z.array(z.unknown()).optional(),
  })
  .loose();
export type OpenRouterPricing = z.infer<typeof PricingSchema>;

export interface TokenPrices {
  readonly input: number | null;
  readonly output: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
}

/** 字符串价格 → 数字；缺失为 null，非法为 NaN */
export function parsePrice(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "number" ? value : Number(value);
}

/** 有负数（-1 = 动态路由）或非法数字时返回 null */
function readPrices(pricing: OpenRouterPricing): TokenPrices | null {
  const prices: TokenPrices = {
    input: parsePrice(pricing.prompt),
    output: parsePrice(pricing.completion),
    cacheRead: parsePrice(pricing.input_cache_read),
    cacheWrite: parsePrice(pricing.input_cache_write),
  };
  const valid = Object.values(prices).every((p) => p === null || (Number.isFinite(p) && p >= 0));
  return valid ? prices : null;
}

function isTimeBand(override: OpenRouterPricing): boolean {
  const timed = ["utc_days", "utc_start", "utc_end"].some((key) => key in override);
  return timed && !("min_prompt_tokens" in override);
}

/** 各时段的价格；时段里没写的字段沿用顶层价格 */
function timeBands(pricing: OpenRouterPricing): readonly TokenPrices[] {
  return (pricing.overrides ?? []).flatMap((item) => {
    const override = PricingSchema.safeParse(item);
    if (!override.success || !isTimeBand(override.data)) return [];
    const prices = readPrices({ ...pricing, ...override.data });
    return prices ? [prices] : [];
  });
}

const usdPerMillion = (perToken: number | null): string =>
  perToken === null ? "—" : `$${roundSig(perToken * 1e6)}`;

export interface StandardPricing {
  readonly prices: TokenPrices;
  readonly notes?: string;
}

/** 标准价（分时段时为高峰价）；价格非法时返回 null */
export function standardPricing(pricing: OpenRouterPricing): StandardPricing | null {
  const base = readPrices(pricing);
  if (!base) return null;
  const cost = (p: TokenPrices): number => blendedPrice(p.input, p.output) ?? 0;
  const ranked = [base, ...timeBands(pricing)].toSorted((a, b) => cost(b) - cost(a));
  const peak = ranked[0] ?? base;
  const offPeak = ranked.at(-1) ?? base;
  if (cost(peak) === cost(offPeak)) return { prices: base };
  const low = `输入 ${usdPerMillion(offPeak.input)}、输出 ${usdPerMillion(offPeak.output)}`;
  return { prices: peak, notes: `${PEAK_NOTE_PREFIX}；空闲时段：${low}` };
}

/** 旧数据存的是抓取时的价格、新数据是高峰价：两者的差是口径变化，不是涨跌 */
export function isTimePricingRebase(
  previousNotes: string | null | undefined,
  nextNotes: string | null | undefined,
): boolean {
  return (
    previousNotes === LEGACY_TIME_PRICING_NOTE && (nextNotes?.startsWith(PEAK_NOTE_PREFIX) ?? false)
  );
}
