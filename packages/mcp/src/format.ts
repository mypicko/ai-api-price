/**
 * 工具结果的文本格式：给大模型读的，简洁、每行一条，价格都带币种和单位，并附上数据日期和来源链接。
 */
import type { Offering, PriceData } from "./data.js";
import { costOf, prices, type Currency, type ModelGroup } from "./query.js";

const SYMBOL: Readonly<Record<Currency, string>> = { USD: "$", CNY: "¥" };

export function money(value: number | null, currency: Currency): string {
  if (value === null) return "n/a";
  if (value === 0) return "free";
  const abs = Math.abs(value);
  const text =
    abs >= 100
      ? Math.round(value).toLocaleString("en-US")
      : abs >= 1
        ? value.toFixed(2)
        : value.toPrecision(3);
  return `${SYMBOL[currency]}${text}`;
}

export function tokens(n: number | null): string {
  if (n === null) return "n/a";
  if (n >= 1_000_000) return `${Math.round((n / 1_000_000) * 10) / 10}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function modelUrl(data: PriceData, slug: string): string {
  return `${data.site}models/${slug}/`;
}

export function footer(data: PriceData): string {
  return `Prices per 1M tokens. Data date ${data.dataDate}. Source: ${data.site}`;
}

/** 「输入 $1.25 / 输出 $10 / 缓存 $0.125」 */
export function priceLine(o: Offering, currency: Currency): string {
  const p = prices(o, currency);
  const approx = o.currency !== currency ? "≈" : "";
  const cache =
    p.cacheRead !== null ? `, cached input ${approx}${money(p.cacheRead, currency)}` : "";
  if (o.isFree) return "free";
  return `input ${approx}${money(p.input, currency)}, output ${approx}${money(p.output, currency)}${cache}`;
}

export function summaryLine(data: PriceData, g: ModelGroup, currency: Currency): string {
  const best = g.offerings.find((o) => !o.isFree && o.blended !== null) ?? g.offerings[0];
  const cheapest = best
    ? `cheapest on ${best.platform}: ${priceLine(best, currency)}`
    : "no live price";
  return `- ${g.displayName} (${g.slug}) · context ${tokens(g.contextWindow)} · ${g.offerings.length} platform(s) · ${cheapest} · ${modelUrl(data, g.slug)}`;
}

export function modelDetail(data: PriceData, g: ModelGroup, currency: Currency): string {
  const rows = g.offerings.map(
    (o, i) => `${i + 1}. ${o.platform}: ${priceLine(o, currency)} (source ${o.sourceUrl})`,
  );
  return [
    `${g.displayName} (${g.slug}) by ${g.vendor}`,
    `Context ${tokens(g.contextWindow)}, max output ${tokens(g.maxOutput)}`,
    `Live offerings, cheapest first:`,
    ...rows,
    `Details and price history: ${modelUrl(data, g.slug)}`,
    footer(data),
  ].join("\n");
}

export function costTable(
  data: PriceData,
  g: ModelGroup,
  inputTokens: number,
  outputTokens: number,
  currency: Currency,
): string {
  const rows = g.offerings.flatMap((o) => {
    const cost = costOf(o, inputTokens, outputTokens, currency);
    return cost === null ? [] : [{ o, cost }];
  });
  const lines = rows
    .toSorted((a, b) => a.cost - b.cost)
    .map(({ o, cost }, i) => `${i + 1}. ${o.platform}: ${money(cost, currency)}`);
  return [
    `Estimated cost of ${g.displayName} for ${tokens(inputTokens)} input + ${tokens(outputTokens)} output tokens (no caching, no tiered pricing):`,
    ...(lines.length > 0 ? lines : ["No platform has both input and output prices."]),
    footer(data),
  ].join("\n");
}
