/**
 * 模型两两对比页（DEV §3.34）：/vs/<a>-vs-<b>/，构建时为热门模型两两生成静态页，
 * 接住「GPT-x vs Claude-y 价格」「DeepSeek 和 Kimi 哪个便宜」这类长尾搜索。
 * - 候选模型：与场景榜单同一口径（有官方报价、通用模型、有可比较的付费价，见 scenarios.ts）
 * - 热门池：每个厂商内按在售平台数 → 收录时间（新的优先）排序，再按厂商轮流取，
 *   保证 OpenAI / Anthropic 这类平台数不多的厂商也有代表；同一主版本只留一个
 * - 池内任意两个模型生成一页（含同厂商，「Sonnet vs Opus」也是常见搜索）
 * - 生成过的页面记在 data/versus-pairs.json（scripts/record-versus.ts，每天跑管线后更新）：
 *   掉出热门池后只要两个模型都还能比，页面继续保留；不能比了（下架、没有付费价）就跳到对比入口页，
 *   不让已收录的网址变成 404
 */
import type { Currency, VersusRecord } from "@aipb/shared";
import type { PublicOffering } from "./derive";
import { baseSlug, cheapestPaid, isGeneral, isOfficial, live } from "./scenarios";
import type { ModelInfo, SiteModel } from "./site-model";

export const VERSUS_POOL_SIZE = 36;
/** 热门对比（入口页顶部）只在池子前 N 名之间挑 */
export const POPULAR_TOP = 12;
export const POPULAR_LIMIT = 24;
export const RELATED_LIMIT = 8;
/** 价格差在 10% 以内算「差不多」 */
export const TIE_RATIO = 1.1;

export interface VersusModel {
  readonly info: ModelInfo;
  /** 用在网址里的短名（池内唯一） */
  readonly key: string;
  /** 池内排名，从 0 开始 */
  readonly rank: number;
  /** 各平台最便宜的在售付费报价 */
  readonly best: PublicOffering;
  /** 官方价（优先 official，其次 official-cn） */
  readonly official: PublicOffering | null;
  /** 在售报价按混合价从低到高（不含免费） */
  readonly cheapest: readonly PublicOffering[];
  readonly platformCount: number;
}

export interface VersusPair {
  readonly a: VersusModel;
  readonly b: VersusModel;
  /** 相对路径（不含 base 和语言前缀）：vs/<a>-vs-<b>/ */
  readonly path: string;
}

export interface Verdict {
  /** 更便宜的一方；差距在 TIE_RATIO 以内为 null */
  readonly cheaper: VersusModel | null;
  readonly pricier: VersusModel | null;
  /** 贵的 / 便宜的（混合价，USD） */
  readonly ratio: number;
}

/** 典型用量（每月 token 数），用来算月成本示例 */
export interface UsageExample {
  readonly id: "chat" | "rag" | "code";
  readonly input: number;
  readonly output: number;
}

export const USAGE_EXAMPLES: readonly UsageExample[] = [
  { id: "chat", input: 10_000_000, output: 3_000_000 },
  { id: "rag", input: 100_000_000, output: 5_000_000 },
  { id: "code", input: 20_000_000, output: 10_000_000 },
];

const blended = (o: PublicOffering): number => o.blended?.usd ?? 0;

/** 网址片段：小写，只留字母、数字、点和连字符 */
export function urlKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

function officialOf(offerings: readonly PublicOffering[]): PublicOffering | null {
  const paid = offerings.filter((o) => isOfficial(o) && !o.isFree && blended(o) > 0);
  return (
    paid.toSorted(
      (a, b) =>
        Number(b.platform === "official") - Number(a.platform === "official") ||
        blended(a) - blended(b),
    )[0] ?? null
  );
}

type Candidate = Omit<VersusModel, "key" | "rank">;

/**
 * 能进对比页的模型。loose = 以前生成过的对比页（掉出热门池后保留）：只要模型没下架、还有在售付费价就行，
 * 不要求官方价和通用模型，数据过期（stale）的报价也算，尽量不让已收录的页面消失
 */
function candidate(info: ModelInfo, loose = false): Candidate | null {
  if (info.status === "removed" || (!loose && info.aliasOf !== null)) return null;
  const offerings = info.offerings.filter((o) => (loose ? o.status === "active" : live(o)));
  if (!loose && !isGeneral(info, offerings)) return null;
  const best = cheapestPaid(offerings);
  if (!best) return null;
  const cheapest = offerings
    .filter((o) => !o.isFree && blended(o) > 0)
    .toSorted(
      (a, b) =>
        blended(a) - blended(b) ||
        Number(isOfficial(b)) - Number(isOfficial(a)) ||
        a.id.localeCompare(b.id),
    );
  return {
    info,
    best,
    official: officialOf(offerings),
    cheapest,
    platformCount: new Set(offerings.map((o) => o.platform)).size,
  };
}

const byPopularity = (a: Candidate, b: Candidate): number =>
  b.platformCount - a.platformCount ||
  b.info.firstSeenAt.localeCompare(a.info.firstSeenAt) ||
  a.info.slug.length - b.info.slug.length ||
  a.info.slug.localeCompare(b.info.slug);

/** 系列名：去掉版本号和日期快照，claude-opus-4.5 / claude-opus-5.5 → claude-opus */
export function familyOf(model: string): string {
  return baseSlug(model)
    .replace(/\d+(\.\d+)*/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

/** 名称里的数字依次组成版本号：qwen3.8-27b → [3.8, 27] */
export function versionOf(model: string): readonly number[] {
  return (baseSlug(model).match(/\d+(\.\d+)?/g) ?? []).map(Number);
}

export function compareVersion(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface Family {
  /** 系列里版本最新的模型 */
  readonly latest: Candidate;
  /** 系列里最多的在售平台数（代表这个系列有多常用） */
  readonly reach: number;
}

function toFamily(members: readonly Candidate[]): Family {
  const sorted = members.toSorted(
    (a, b) =>
      compareVersion(versionOf(b.info.model), versionOf(a.info.model)) || byPopularity(a, b),
  );
  const latest = sorted[0];
  if (!latest) throw new Error("toFamily: 空系列");
  return { latest, reach: Math.max(...members.map((m) => m.platformCount)) };
}

/** 每个厂商一条队列：每个系列只取最新版，系列按常用程度排序 */
function vendorQueues(model: SiteModel): readonly (readonly Candidate[])[] {
  const all = model.models.flatMap((info) => {
    const c = candidate(info);
    return c ? [c] : [];
  });
  const queues = [...Map.groupBy(all, (c) => c.info.vendor).values()].map((list) =>
    [...Map.groupBy(list, (c) => familyOf(c.info.model)).values()]
      .map(toFamily)
      .toSorted((a, b) => b.reach - a.reach || byPopularity(a.latest, b.latest))
      .map((f) => f.latest),
  );
  // 厂商按「报价覆盖面」排序：所有候选模型的在售平台数之和，越大说明越多人在买
  const reach = (q: readonly Candidate[]): number => q.reduce((sum, c) => sum + c.platformCount, 0);
  return queues.toSorted(
    (a, b) =>
      reach(b) - reach(a) || (a[0]?.info.vendor ?? "").localeCompare(b[0]?.info.vendor ?? ""),
  );
}

/** 按厂商轮流取：每个厂商的第 1 名，然后第 2 名……直到凑满 size */
function roundRobin(queues: readonly (readonly Candidate[])[], size: number): readonly Candidate[] {
  const picked: Candidate[] = [];
  const depth = Math.max(0, ...queues.map((q) => q.length));
  for (let i = 0; i < depth && picked.length < size; i++)
    for (const q of queues) {
      const c = q[i];
      if (c && picked.length < size) picked.push(c);
    }
  return picked;
}

function withKeys(picked: readonly Candidate[]): readonly VersusModel[] {
  const counts = new Map<string, number>();
  for (const c of picked) {
    const k = urlKey(c.info.model);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return picked.map((c, rank) => {
    const short = urlKey(c.info.model);
    const key = (counts.get(short) ?? 0) > 1 ? urlKey(`${c.info.vendor}-${c.info.model}`) : short;
    return { ...c, key, rank };
  });
}

export function versusPool(model: SiteModel, size = VERSUS_POOL_SIZE): readonly VersusModel[] {
  return withKeys(roundRobin(vendorQueues(model), size));
}

/** 两个模型按 key 字母序排列，同一对只生成一页 */
export function versusPath(x: VersusModel, y: VersusModel): string {
  const [a, b] = x.key <= y.key ? [x, y] : [y, x];
  return `vs/${a.key}-vs-${b.key}/`;
}

export function versusPairs(pool: readonly VersusModel[]): readonly VersusPair[] {
  return pool.flatMap((x, i) =>
    pool.slice(i + 1).map((y) => {
      const [a, b] = x.key <= y.key ? [x, y] : [y, x];
      return { a, b, path: versusPath(a, b) };
    }),
  );
}

const pairRank = (p: VersusPair): number => p.a.rank + p.b.rank;

/** 入口页顶部的热门对比：池子前 POPULAR_TOP 名之间、优先跨厂商 */
export function popularPairs(
  pairs: readonly VersusPair[],
  limit = POPULAR_LIMIT,
): readonly VersusPair[] {
  return pairs
    .filter((p) => p.a.rank < POPULAR_TOP && p.b.rank < POPULAR_TOP)
    .toSorted(
      (x, y) =>
        Number(x.a.info.vendor === x.b.info.vendor) - Number(y.a.info.vendor === y.b.info.vendor) ||
        pairRank(x) - pairRank(y) ||
        x.path.localeCompare(y.path),
    )
    .slice(0, limit);
}

/** 和某个模型相关的对比（按对手的池内排名），可排除当前页 */
export function pairsFor(
  pairs: readonly VersusPair[],
  slug: string,
  limit = RELATED_LIMIT,
  exclude?: string,
): readonly VersusPair[] {
  const other = (p: VersusPair): VersusModel => (p.a.info.slug === slug ? p.b : p.a);
  return pairs
    .filter((p) => (p.a.info.slug === slug || p.b.info.slug === slug) && p.path !== exclude)
    .toSorted((x, y) => other(x).rank - other(y).rank)
    .slice(0, limit);
}

export function versusVerdict(a: VersusModel, b: VersusModel): Verdict {
  const pa = blended(a.best);
  const pb = blended(b.best);
  const [low, high] = pa <= pb ? [a, b] : [b, a];
  const ratio = Math.min(pa, pb) > 0 ? Math.max(pa, pb) / Math.min(pa, pb) : 1;
  return ratio < TIE_RATIO
    ? { cheaper: null, pricier: null, ratio }
    : { cheaper: low, pricier: high, ratio };
}

/** 某个用量下的月成本；输入或输出价缺失时 null */
export function usageCost(
  o: PublicOffering,
  usage: UsageExample,
  currency: Currency,
): number | null {
  const prices = currency === "USD" ? o.converted.usd : o.converted.cny;
  if (prices.input === null || prices.output === null) return null;
  return (usage.input / 1_000_000) * prices.input + (usage.output / 1_000_000) * prices.output;
}

/** 倍数文案：1.5 → "1.5"，12.34 → "12" */
export function formatRatio(ratio: number): string {
  return ratio >= 10 ? Math.round(ratio).toString() : ratio.toFixed(1);
}

export interface SiteVersus {
  readonly pool: readonly VersusModel[];
  /** 当前热门池的两两对比，加上以前生成过、两个模型都还能比的对比 */
  readonly pairs: readonly VersusPair[];
  readonly byPath: ReadonlyMap<string, VersusPair>;
  /** 以前生成过、现在不能比了的对比页路径（跳到对比入口页） */
  readonly retired: readonly string[];
}

/** 不在热门池里的模型：排在池子后面（按 slug 排，结果稳定） */
function outsiders(
  model: SiteModel,
  history: readonly VersusRecord[],
  pool: readonly VersusModel[],
): ReadonlyMap<string, VersusModel> {
  const inPool = new Set(pool.map((m) => m.info.slug));
  const slugs = [...new Set(history.flatMap((r) => [r.a, r.b]))]
    .filter((slug) => !inPool.has(slug))
    .toSorted();
  const infos = new Map(model.models.map((info) => [info.slug, info] as const));
  const result = new Map<string, VersusModel>();
  for (const slug of slugs) {
    const info = infos.get(slug);
    const c = info ? candidate(info, true) : null;
    if (c) result.set(slug, { ...c, key: urlKey(c.info.model), rank: pool.length + result.size });
  }
  return result;
}

/** 以前生成过的对比：两个模型都还能比的保留（网址不变），否则记为 retired */
export function keptPairs(
  model: SiteModel,
  pool: readonly VersusModel[],
  current: ReadonlySet<string>,
  history: readonly VersusRecord[],
): { readonly kept: readonly VersusPair[]; readonly retired: readonly string[] } {
  const bySlug = new Map<string, VersusModel>([
    ...outsiders(model, history, pool),
    ...pool.map((m) => [m.info.slug, m] as const),
  ]);
  const side = (slug: string, key: string): VersusModel | null => {
    const m = bySlug.get(slug);
    return m && m.key !== key ? { ...m, key } : (m ?? null);
  };
  const kept: VersusPair[] = [];
  const retired: string[] = [];
  for (const r of history) {
    if (current.has(r.path)) continue;
    const a = side(r.a, r.aKey);
    const b = side(r.b, r.bKey);
    if (a && b && r.a !== r.b) kept.push({ a, b, path: r.path });
    else retired.push(r.path);
  }
  return { kept, retired };
}

/** 把这次生成的对比合并进记录（已有的保留原样，新的记上日期），按 path 排序 */
export function mergeVersusHistory(
  history: readonly VersusRecord[],
  pairs: readonly VersusPair[],
  date: string,
): readonly VersusRecord[] {
  const byPath = new Map(history.map((r) => [r.path, r] as const));
  for (const p of pairs)
    if (!byPath.has(p.path))
      byPath.set(p.path, {
        path: p.path,
        a: p.a.info.slug,
        aKey: p.a.key,
        b: p.b.info.slug,
        bKey: p.b.key,
        firstSeen: date,
      });
  return [...byPath.values()].toSorted((x, y) => x.path.localeCompare(y.path));
}

const cache = new WeakMap<SiteModel, SiteVersus>();

/** 每次构建只算一次（1000+ 个页面共用） */
export function siteVersus(model: SiteModel): SiteVersus {
  const cached = cache.get(model);
  if (cached) return cached;
  const pool = versusPool(model);
  const current = versusPairs(pool);
  const { kept, retired } = keptPairs(
    model,
    pool,
    new Set(current.map((p) => p.path)),
    model.data.versusHistory,
  );
  const pairs = [...current, ...kept];
  const result = {
    pool,
    pairs,
    byPath: new Map(pairs.map((p) => [p.path, p] as const)),
    retired,
  };
  cache.set(model, result);
  return result;
}
