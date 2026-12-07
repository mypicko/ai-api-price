/**
 * 查询逻辑（纯函数）：按模型分组、模糊查找、找最便宜、对比、估算成本。
 * 只看在售且本次抓取成功的报价（status = active 且 stale = false）。
 */
import type { Offering, PriceData } from "./data.js";

export type Currency = "USD" | "CNY";

export interface ModelGroup {
  readonly slug: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly contextWindow: number | null;
  readonly maxOutput: number | null;
  /** 在售报价，混合价从低到高（免费的在最前） */
  readonly offerings: readonly Offering[];
}

const live = (o: Offering): boolean => o.status === "active" && !o.stale;
/** 混合价（USD），取 6 位有效数字：换算误差（3.9999999 vs 4）不影响「同价官方优先」 */
const blended = (o: Offering): number =>
  o.blended === null ? Number.POSITIVE_INFINITY : Number(o.blended.usd.toPrecision(6));
const isOfficial = (o: Offering): boolean => o.platform.startsWith("official");

/** 去掉空格、连字符、下划线、点，大小写不敏感：「GPT 5.1」和「gpt-5.1」都变成 gpt51 */
export function squash(text: string): string {
  return text.toLowerCase().replace(/[\s\-_.:/]+/g, "");
}

/** 按 modelSlug 分组（不用 Map.groupBy：npm 包要支持 Node 20） */
function bySlug(offerings: readonly Offering[]): readonly (readonly Offering[])[] {
  const groups = new Map<string, Offering[]>();
  for (const o of offerings) groups.set(o.modelSlug, [...(groups.get(o.modelSlug) ?? []), o]);
  return [...groups.values()];
}

export function groupModels(data: PriceData): readonly ModelGroup[] {
  return bySlug(data.offerings.filter(live)).flatMap((list) => {
    const sorted = list.toSorted(
      (a, b) =>
        blended(a) - blended(b) ||
        Number(isOfficial(b)) - Number(isOfficial(a)) ||
        a.id.localeCompare(b.id),
    );
    const head = sorted.find(isOfficial) ?? sorted[0];
    if (!head) return [];
    return [
      {
        slug: head.modelSlug,
        displayName: head.displayName,
        vendor: head.vendor,
        contextWindow:
          head.contextWindow ?? sorted.find((o) => o.contextWindow)?.contextWindow ?? null,
        maxOutput: head.maxOutput ?? sorted.find((o) => o.maxOutput)?.maxOutput ?? null,
        offerings: sorted,
      },
    ];
  });
}

/** 每个查询词（空格分开）都要出现在 slug 或展示名里 */
function matches(group: ModelGroup, query: string): boolean {
  const hay = squash(`${group.slug} ${group.displayName}`);
  return query
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(squash(word)));
}

/** 越接近完整名称越靠前，其次在售平台多的靠前 */
function relevance(group: ModelGroup, query: string): number {
  const q = squash(query);
  const model = squash(group.slug.split("/")[1] ?? group.slug);
  if (model === q || squash(group.displayName) === q || squash(group.slug) === q) return 0;
  if (model.startsWith(q)) return 1;
  return 2;
}

/** 名称里的数字依次组成版本号：claude-opus-5.5 → [5.5]；用于同等匹配时新版本优先 */
export function versionOf(slug: string): readonly number[] {
  return (slug.match(/\d+(\.\d+)?/g) ?? []).map(Number);
}

function newerFirst(a: ModelGroup, b: ModelGroup): number {
  const va = versionOf(a.slug.split("/")[1] ?? "");
  const vb = versionOf(b.slug.split("/")[1] ?? "");
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const diff = (vb[i] ?? -1) - (va[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function searchModels(
  groups: readonly ModelGroup[],
  query: string,
  limit: number,
): readonly ModelGroup[] {
  return groups
    .filter((g) => matches(g, query))
    .toSorted(
      (a, b) =>
        relevance(a, query) - relevance(b, query) ||
        newerFirst(a, b) ||
        b.offerings.length - a.offerings.length ||
        a.slug.length - b.slug.length ||
        a.slug.localeCompare(b.slug),
    )
    .slice(0, limit);
}

/** 精确 slug → 精确模型 ID / 展示名 → 模糊查找的第一个 */
export function resolveModel(groups: readonly ModelGroup[], ref: string): ModelGroup | null {
  const q = squash(ref);
  return (
    groups.find((g) => g.slug === ref.trim().toLowerCase()) ??
    groups.find((g) => squash(g.slug.split("/")[1] ?? "") === q || squash(g.displayName) === q) ??
    searchModels(groups, ref, 1)[0] ??
    null
  );
}

export interface CheapestFilter {
  readonly query?: string;
  readonly vendor?: string;
  readonly minContext?: number;
  readonly includeFree?: boolean;
  readonly limit: number;
}

/** 每个模型取它最便宜的一家，再按价格排序 */
export function findCheapest(
  groups: readonly ModelGroup[],
  filter: CheapestFilter,
): readonly { group: ModelGroup; offering: Offering }[] {
  const vendor = filter.vendor?.trim().toLowerCase();
  return groups
    .filter((g) => (filter.query ? matches(g, filter.query) : true))
    .filter((g) => (vendor ? g.vendor === vendor : true))
    .filter((g) => (filter.minContext ? (g.contextWindow ?? 0) >= filter.minContext : true))
    .flatMap((group) => {
      const offering = group.offerings.find(
        (o) => o.blended !== null && (filter.includeFree ? true : !o.isFree),
      );
      return offering ? [{ group, offering }] : [];
    })
    .toSorted(
      (a, b) =>
        blended(a.offering) - blended(b.offering) || a.group.slug.localeCompare(b.group.slug),
    )
    .slice(0, filter.limit);
}

export function prices(o: Offering, currency: Currency) {
  return currency === "USD" ? o.converted.usd : o.converted.cny;
}

/** 一次（或一个月）的费用：tokens / 1e6 × 每百万价格 */
export function costOf(
  o: Offering,
  inputTokens: number,
  outputTokens: number,
  currency: Currency,
): number | null {
  const p = prices(o, currency);
  if (p.input === null || p.output === null) return null;
  return (inputTokens / 1_000_000) * p.input + (outputTokens / 1_000_000) * p.output;
}
