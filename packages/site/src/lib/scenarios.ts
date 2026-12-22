/**
 * 场景榜单（DEV §3.33）：/best/<场景>/，每个场景列出最便宜的 20 个模型，每天随数据自动更新。
 * - 场景：国产大模型（国内厂商）、百万上下文（≥ 100 万 tokens）、能看图（支持图片输入）、
 *   编程专用（模型名含 coder / codex / codestral / devstral / -code）、免费可用（有免费报价）
 * - 只收有官方报价（official / official-cn）的模型，过滤掉只在转售平台上的冷门微调；
 *   再排除 LoRA、base、OCR、翻译、向量、语音、音乐生成、审核等非通用模型和 3B 以下的小模型
 * - 每个模型取它在各平台里最便宜的在售报价（混合价 3:1，USD 比较；不含免费、过期、
 *   相对同模型其它平台异常低的价格，同 V9），价格相同时官方优先
 * - 带日期的快照版、-latest / -preview 别名和主版本只留最便宜的一个
 * - 免费榜：官方免费排前面，其余按提供免费的平台数、上下文从多到少
 */
import type { PublicOffering } from "./derive";
import { lowOutlierFields } from "./shared-client";
import { type ModelInfo, type SiteModel, vendorRegion } from "./site-model";

export const SCENARIO_LIMIT = 20;
const MILLION_CONTEXT = 1_000_000;
const OFFICIAL: ReadonlySet<string> = new Set(["official", "official-cn"]);

export type ScenarioId = "chinese" | "long-context" | "vision" | "coding" | "free";

export interface Scenario {
  readonly id: ScenarioId;
  /** 相对路径（不含 base 和语言前缀） */
  readonly path: string;
  /** 文案键名片段：best.<msg>.title / .short / .lead */
  readonly msg: string;
  readonly match: (info: ModelInfo, model: SiteModel) => boolean;
}

export interface ScenarioRow {
  readonly info: ModelInfo;
  /** 代表价（最便宜的报价；免费榜是免费报价） */
  readonly best: PublicOffering;
  /** 在售平台数 */
  readonly platformCount: number;
}

const CODING = /coder|codex|codestral|devstral|(^|-)code(-|$)/i;
/** 非通用模型：LoRA、base、OCR、翻译（含混元 mt）、分析、向量、重排、语音、音乐 / 图像生成、审核 */
const SPECIAL =
  /lora|(^|-)base(-|$)|ocr|translat|(^|-)mt\d*(-|$)|analysis|embed|rerank|tts|asr|audio|speech|whisper|lyria|music|imagen|guard|moderation/i;
/** 3B 及以下（0.5b、1.5b、3b、1b…） */
const TINY = /(^|-)(0\.\d+|1(\.\d+)?|2|3)b(-|$)/i;

/** 去掉日期快照后缀和 -latest / -preview：glm-4-250414 → glm-4，codestral-2501 → codestral */
export function baseSlug(slug: string): string {
  return slug
    .replace(/-(latest|preview)$/, "")
    .replace(/-(\d{4}-\d{2}-\d{2}|\d{8}|\d{6}|\d{4})$/, "")
    .replace(/-(latest|preview)$/, "");
}

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "chinese",
    path: "best/chinese/",
    msg: "chinese",
    match: (i, m) => vendorRegion(m, i.vendor) === "cn",
  },
  {
    id: "long-context",
    path: "best/long-context/",
    msg: "longContext",
    match: (i) => (i.contextWindow ?? 0) >= MILLION_CONTEXT,
  },
  {
    id: "vision",
    path: "best/vision/",
    msg: "vision",
    match: (i) => i.modalities.includes("image"),
  },
  { id: "coding", path: "best/coding/", msg: "coding", match: (i) => CODING.test(i.model) },
  { id: "free", path: "best/free/", msg: "free", match: () => true },
];

export function scenarioById(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

export const live = (o: PublicOffering): boolean => o.status === "active" && !o.stale;
const blended = (o: PublicOffering): number => o.blended?.usd ?? 0;
export const isOfficial = (o: PublicOffering): boolean => OFFICIAL.has(o.platform);

export function isGeneral(info: ModelInfo, offerings: readonly PublicOffering[]): boolean {
  return (
    info.status !== "removed" &&
    offerings.some(isOfficial) &&
    !SPECIAL.test(info.model) &&
    !TINY.test(info.model)
  );
}

export function cheapestPaid(offerings: readonly PublicOffering[]): PublicOffering | null {
  const paid = offerings.filter((o) => !o.isFree && blended(o) > 0);
  const valid = paid.filter(
    (o) =>
      lowOutlierFields(
        o.converted.usd,
        paid.filter((p) => p.id !== o.id).map((p) => p.converted.usd),
      ).length === 0,
  );
  return (
    valid.toSorted(
      (a, b) =>
        blended(a) - blended(b) ||
        Number(isOfficial(b)) - Number(isOfficial(a)) ||
        a.id.localeCompare(b.id),
    )[0] ?? null
  );
}

function rowFor(info: ModelInfo, free: boolean): ScenarioRow | null {
  if (info.aliasOf !== null) return null;
  const offerings = info.offerings.filter(live);
  if (!isGeneral(info, offerings)) return null;
  const best = free
    ? (offerings
        .filter((o) => o.isFree)
        .toSorted((a, b) => Number(isOfficial(b)) - Number(isOfficial(a)))[0] ?? null)
    : cheapestPaid(offerings);
  if (!best) return null;
  return { info, best, platformCount: new Set(offerings.map((o) => o.platform)).size };
}

const freeCount = (r: ScenarioRow): number =>
  r.info.offerings.filter((o) => live(o) && o.isFree).length;

const byPrice = (a: ScenarioRow, b: ScenarioRow): number =>
  blended(a.best) - blended(b.best) ||
  a.info.slug.length - b.info.slug.length ||
  a.info.slug.localeCompare(b.info.slug);

const byFree = (a: ScenarioRow, b: ScenarioRow): number =>
  Number(isOfficial(b.best)) - Number(isOfficial(a.best)) ||
  freeCount(b) - freeCount(a) ||
  (b.info.contextWindow ?? 0) - (a.info.contextWindow ?? 0) ||
  a.info.slug.localeCompare(b.info.slug);

export function scenarioRows(
  model: SiteModel,
  id: ScenarioId,
  limit = SCENARIO_LIMIT,
): readonly ScenarioRow[] {
  const scenario = scenarioById(id);
  if (!scenario) return [];
  const free = id === "free";
  const rows = model.models
    .filter((info) => scenario.match(info, model))
    .flatMap((info) => {
      const row = rowFor(info, free);
      return row ? [row] : [];
    })
    .toSorted(free ? byFree : byPrice);
  const seen = new Set<string>();
  return rows
    .filter((r) => {
      const key = baseSlug(r.info.slug);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}
