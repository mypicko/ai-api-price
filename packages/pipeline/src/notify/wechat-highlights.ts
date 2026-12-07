/**
 * 公众号日报的「看点」：从当天变动里挑出最值得说的几件事，用来写标题、摘要、开头的「今日看点」和封面。
 * - 打分：官方视频/图像新模型 > 官方文本新模型 > 官方降价 > 官方视频/图像变价 > 官方涨价 > 官方下架
 *   > 第三方平台比官方便宜（只在降幅 ≥ 10% 且确实低于官方价时才算）
 * - 第三方平台的变动一律写明平台（「GLM 5.2 在 Chutes 降价 71%」），不让读者误以为是官方调价
 * - 标题：看点在前、「AI 价格日报 12/7」在后；放不下时先缩短后缀，再换更短的写法，不把名字截成半截
 */
import { formatPct, type ChangeEvent, type MediaKind, type MediaUnit } from "@aipb/shared";
import { escapeHtml } from "./format";
import {
  type ArticleContext,
  blendedCny,
  groupModels,
  MAX_DIGEST_LENGTH,
  MAX_TITLE_LENGTH,
  maxPct,
  mediaMoney,
  money,
  type ModelGroup,
  shortDate,
  truncate,
} from "./wechat-ui";

export const MAX_HIGHLIGHTS = 3;
/** 第三方降价至少这么多才进看点 */
const OTHER_MIN_DROP = 0.1;

/** 当天要写进日报的变动，已按重要性排好序 */
export interface DailyEvents {
  /** 官方文本模型 */
  readonly added: readonly ChangeEvent[];
  readonly down: readonly ChangeEvent[];
  readonly up: readonly ChangeEvent[];
  readonly removed: readonly ChangeEvent[];
  /** 官方视频/图像（新模型、涨降价、下架） */
  readonly media: readonly ChangeEvent[];
  readonly mediaUnits: Readonly<Record<string, MediaUnit>>;
  /** 第三方平台的文本模型新上线、涨降价 */
  readonly others: readonly ChangeEvent[];
}

export interface Highlight {
  readonly score: number;
  /** 标题主体的几种写法，由长到短 */
  readonly titles: readonly string[];
  /** 「今日看点」里的一句话（HTML，已转义） */
  readonly line: string;
  /** 摘要、封面用的短句（纯文本） */
  readonly short: string;
}

const KIND_LABEL: Readonly<Record<MediaKind, string>> = { image: "图像", video: "视频" };
const strong = (text: string): string => `<strong>${escapeHtml(text)}</strong>`;
const pctText = (e: ChangeEvent): string => formatPct(maxPct(e)).replace(/^[+-]/, "");

/** 名字里已经带厂商名（或其中一个词）时不再重复写：「DeepSeek V4」「月之暗面 Kimi」+「Kimi K3」 */
export function withVendor(vendor: string, name: string): string {
  const lower = name.toLowerCase();
  const words = vendor.split(/\s+/).filter((w) => w.length >= 2);
  return words.some((w) => lower.includes(w.toLowerCase())) ? name : `${vendor} ${name}`;
}

const unique = (list: readonly string[]): readonly string[] => [...new Set(list)];

function mediaNewHighlights(ev: DailyEvents, ctx: ArticleContext): readonly Highlight[] {
  const groups = new Map<string, ChangeEvent[]>();
  for (const e of ev.media.filter((x) => x.type === "new_model")) {
    const kind = ctx.mediaPriceOf?.(e.offeringId)?.kind ?? "image";
    const key = `${e.vendor}|${kind}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups.values()].map((list) => {
    const first = list[0] as ChangeEvent;
    const prices = list.flatMap((e) => {
      const p = ctx.mediaPriceOf?.(e.offeringId);
      const low = p?.range?.[0] ?? p?.output ?? null;
      return p && low !== null ? [{ low, p }] : [];
    });
    const cheapest = prices.toSorted((a, b) => a.low - b.low)[0];
    const price = cheapest
      ? mediaMoney(cheapest.low, cheapest.p.currency, cheapest.p.unit, ctx.usdCny)
      : null;
    const kind = KIND_LABEL[cheapest?.p.kind ?? "image"];
    const vendor = ctx.vendorName(first.vendor);
    const n = list.length;
    const what = n > 1 ? `上线 ${n} 款${kind}模型` : `${first.displayName} 上线`;
    const head = n > 1 ? `${vendor} ${what}` : withVendor(vendor, what);
    const low = price ? `，低至 ${price}` : "";
    const names = list.slice(0, 2).map((e) => e.displayName);
    return {
      score: 100 + n,
      titles: unique([
        `${head}${low}`,
        head,
        n > 1 ? `${n} 款${kind}新模型上线` : `${first.displayName} 上线`,
        `${kind}新模型上线`,
      ]),
      line: `${strong(vendor)} 上线 ${n > 1 ? `${n} 款${kind}模型（${escapeHtml(names.join("、"))}${n > 2 ? " 等" : ""}）` : `${kind}模型 ${strong(first.displayName)}`}${price ? `，生成价低至 ${strong(price)}` : ""}。`,
      short: `${head}${low}`,
    };
  });
}

function textNewHighlights(ev: DailyEvents, ctx: ArticleContext): readonly Highlight[] {
  return groupModels(ev.added).map((g: ModelGroup) => {
    const vendor = ctx.vendorName(g.first.vendor);
    const name = g.first.displayName;
    const price = ctx.priceOf(g.first.offeringId);
    const priceLine = price
      ? `，官方价输入 ${strong(money(price.input, price.currency, ctx.usdCny))} / 输出 ${strong(money(price.output, price.currency, ctx.usdCny))}（每百万 tokens）`
      : "";
    return {
      score: 95,
      titles: unique([
        `${withVendor(vendor, name)} 上线`,
        `${name} 上线`,
        `${vendor} 新模型上线`,
        "新模型上线",
      ]),
      line: `${strong(withVendor(vendor, name))} 上线${priceLine}。`,
      short: `${withVendor(vendor, name)} 上线`,
    };
  });
}

/** 涨跌幅最大的那个价格字段，写成「输出 ¥8.00 → ¥4.00」 */
function biggestField(e: ChangeEvent, ctx: ArticleContext, unit?: MediaUnit): string {
  const f = e.fields
    .filter((x) => x.field !== "contextWindow")
    .toSorted((a, b) => Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0))[0];
  if (!f) return "";
  const label =
    { input: unit ? "输入图" : "输入", output: unit ? "生成" : "输出" }[f.field as "input"] ??
    "缓存";
  const fmt = (v: number | null) =>
    unit
      ? mediaMoney(v, e.currency, f.field === "input" ? "per_image" : unit, ctx.usdCny)
      : money(v, e.currency, ctx.usdCny);
  return `${label} ${fmt(f.old)} → ${strong(fmt(f.new))}`;
}

function officialChange(e: ChangeEvent, ctx: ArticleContext, unit?: MediaUnit): Highlight {
  const down = e.type === "price_down";
  const act = down ? "降价" : "涨价";
  const vendor = ctx.vendorName(e.vendor);
  const pct = pctText(e);
  const full = withVendor(vendor, e.displayName);
  const base = (down ? 80 : 60) + Math.min(maxPct(e), 1) * 10;
  return {
    score: unit ? base - 3 : base,
    titles: unique([
      `${full} ${act} ${pct}`,
      `${e.displayName} ${act} ${pct}`,
      `${e.displayName} ${act}`,
      `${vendor} ${act} ${pct}`,
      `${vendor} ${act}`,
      `模型${act}`,
    ]),
    line: `${strong(full)} 官方${act} ${pct}：${biggestField(e, ctx, unit)}。`,
    short: `${full} 官方${act} ${pct}`,
  };
}

function removedHighlight(ev: DailyEvents, ctx: ArticleContext): readonly Highlight[] {
  const list = [...ev.removed, ...ev.media.filter((e) => e.type === "removed")];
  const first = list[0];
  if (!first) return [];
  const one = list.length === 1;
  const head = one
    ? `${ctx.vendorName(first.vendor)} 下架 ${first.displayName}`
    : `${list.length} 个官方模型下架`;
  const names = list
    .slice(0, 3)
    .map((e) => e.displayName)
    .join("、");
  return [
    {
      score: 25,
      titles: unique([head, `${list.length} 个官方模型下架`]),
      line: `官方下架 ${list.length} 个模型：${escapeHtml(names)}${list.length > 3 ? " 等" : ""}，还在用的记得换。`,
      short: head,
    },
  ];
}

/** 第三方平台降价后比官方价还便宜：读者最关心的省钱机会 */
function cheaperThanOfficial(e: ChangeEvent, ctx: ArticleContext): Highlight | null {
  if (e.type !== "price_down" || maxPct(e) < OTHER_MIN_DROP) return null;
  const now = ctx.priceOf(e.offeringId);
  const official = ctx.officialPriceOf?.(e.modelSlug);
  if (!now || !official) return null;
  const mine = blendedCny(now, ctx.usdCny);
  const theirs = blendedCny(official, ctx.usdCny);
  if (mine === null || theirs === null || theirs <= 0 || mine >= theirs) return null;
  const saving = Math.round((1 - mine / theirs) * 100);
  const platform = ctx.platformName(e.platform);
  const vendor = ctx.vendorName(e.vendor);
  return {
    score: 30 + saving / 10,
    titles: unique([
      `${e.displayName} 在 ${platform} 降价 ${pctText(e)}`,
      `${e.displayName} 第三方降价 ${pctText(e)}`,
    ]),
    line: `${strong(e.displayName)} 在 ${escapeHtml(platform)} 降价 ${pctText(e)}，现在输入 ${strong(money(now.input, now.currency, ctx.usdCny))} / 输出 ${strong(money(now.output, now.currency, ctx.usdCny))}，比 ${escapeHtml(vendor)} 官方价便宜约 ${strong(`${saving}%`)}。`,
    short: `${e.displayName} 在 ${platform} 比官方便宜 ${saving}%`,
  };
}

export function buildHighlights(ev: DailyEvents, ctx: ArticleContext): readonly Highlight[] {
  const mediaChanges = ev.media
    .filter((e) => e.type === "price_down" || e.type === "price_up")
    .map((e) => officialChange(e, ctx, ev.mediaUnits[e.offeringId] ?? "per_image"));
  return [
    ...mediaNewHighlights(ev, ctx),
    ...textNewHighlights(ev, ctx),
    ...[...ev.down, ...ev.up].map((e) => officialChange(e, ctx)),
    ...mediaChanges,
    ...removedHighlight(ev, ctx),
    ...ev.others.flatMap((e) => cheaperThanOfficial(e, ctx) ?? []),
  ].toSorted((a, b) => b.score - a.score);
}

/** 看点在前、日期在后；按「写法 × 后缀」依次找第一个放得下的 */
export function buildTitle(date: string, top: Highlight | undefined): string {
  const d = shortDate(date);
  const titles = top?.titles ?? ["今日 AI 模型价格变动"];
  const suffixes = [`｜AI 价格日报 ${d}`, `｜价格日报 ${d}`, ""];
  for (const t of titles)
    for (const s of suffixes) if (t.length + s.length <= MAX_TITLE_LENGTH) return `${t}${s}`;
  return truncate(titles.at(-1) ?? "", MAX_TITLE_LENGTH);
}

/** 摘要：前两条看点；放不下第二条时只写第一条，后面补上变动统计 */
export function buildDigest(highlights: readonly Highlight[], counts: string): string {
  const [a, b] = highlights;
  if (!a) return truncate(counts, MAX_DIGEST_LENGTH);
  const two = b ? `${a.short}；${b.short}` : a.short;
  const text = two.length <= MAX_DIGEST_LENGTH ? two : a.short;
  const withCounts = `${text}。${counts}`;
  return truncate(withCounts.length <= MAX_DIGEST_LENGTH ? withCounts : text, MAX_DIGEST_LENGTH);
}
