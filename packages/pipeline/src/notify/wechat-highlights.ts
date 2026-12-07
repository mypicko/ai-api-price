/**
 * 公众号日报的「看点」：从当天变动里挑出最值得说的几件事，用来写标题、摘要、开头导语和封面。
 * - 文案按人说话的口气写（「OpenAI 一口气上了 8 款图像模型，最便宜的档位 3.2 分一张」），
 *   不用「生成价低至」「官方降价 50%：输出 ¥8.00 → ¥4.00」这类模板腔，正文不加粗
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
const plain = escapeHtml;
/** 正好一半时说「一半」，读起来更像人话 */
const amountText = (e: ChangeEvent): string =>
  Math.abs(maxPct(e) - 0.5) < 0.005 ? "一半" : ` ${pctText(e)}`;
const pctText = (e: ChangeEvent): string => formatPct(maxPct(e)).replace(/^[+-]/, "");

/** 名字里已经带厂商名（或其中一个词）时不再重复写：「DeepSeek V4」「月之暗面 Kimi」+「Kimi K3」 */
export function withVendor(vendor: string, name: string): string {
  const lower = name.toLowerCase();
  const words = vendor.split(/\s+/).filter((w) => w.length >= 2);
  return words.some((w) => lower.includes(w.toLowerCase())) ? name : `${vendor} ${name}`;
}

/** 中英文之间留空格、中文之间不留：「比智谱 GLM 官方」「比 DeepSeek 官方」 */
export function cjkSpaced(word: string): string {
  const latin = (ch: string | undefined): boolean => ch !== undefined && /[\x21-\x7e]/.test(ch);
  return `${latin(word[0]) ? " " : ""}${word}${latin(word.at(-1)) ? " " : ""}`;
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
    const head =
      n > 1
        ? `${vendor} 一口气上了 ${n} 款${kind}模型`
        : `${withVendor(vendor, first.displayName)} 上线`;
    const low = price ? `，最便宜 ${price}` : "";
    const names = list.slice(0, 2).map((e) => e.displayName);
    const line =
      n > 1
        ? `${plain(vendor)} 一口气上了 ${n} 款${kind}模型（${plain(names.join("、"))}${n > 2 ? " 这些" : ""}）${price ? `，最便宜的档位 ${price}` : ""}。`
        : `${plain(vendor)} 上了新的${kind}模型 ${plain(first.displayName)}${price ? `，最便宜 ${price}` : ""}。`;
    return {
      score: 100 + n,
      titles: unique([
        `${head}${low}`,
        head,
        n > 1 ? `${vendor} 上了 ${n} 款${kind}模型` : `${first.displayName} 上线`,
        n > 1 ? `${n} 款${kind}新模型上线` : `${kind}新模型上线`,
      ]),
      line,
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
      ? `，官方价每百万 tokens 输入 ${money(price.input, price.currency, ctx.usdCny)}、输出 ${money(price.output, price.currency, ctx.usdCny)}`
      : "";
    const full = withVendor(vendor, name);
    const opening =
      full === name ? `${plain(name)} 上线了` : `${plain(vendor)} 上了新模型 ${plain(name)}`;
    return {
      score: 95,
      titles: unique([
        `${withVendor(vendor, name)} 上线`,
        `${name} 上线`,
        `${vendor} 新模型上线`,
        "新模型上线",
      ]),
      line: `${opening}${priceLine}。`,
      short: `${withVendor(vendor, name)} 上线`,
    };
  });
}

/** 涨跌幅最大的那个价格字段，写成「输出从 8 元降到 4 元」 */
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
  const verb = (f.pct ?? 0) < 0 ? "降到" : "涨到";
  return `${label}从${cjkSpaced(fmt(f.old))}${verb}${cjkSpaced(fmt(f.new)).trimEnd()}`;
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
    line: `${plain(full)} 官方${act}${amountText(e)}，${biggestField(e, ctx, unit)}。`,
    short: `${full} 官方${act}${amountText(e)}`,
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
      line: `官方下架了 ${plain(names)}${list.length > 3 ? ` 等 ${list.length} 个模型` : ""}，还在用的得换了。`,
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
    line: `${plain(e.displayName)} 在 ${plain(platform)} 降了 ${pctText(e)}，现在输入 ${money(now.input, now.currency, ctx.usdCny)}、输出 ${money(now.output, now.currency, ctx.usdCny)}，比${cjkSpaced(plain(vendor))}官方还便宜 ${saving}%。`,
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

/** 摘要：前两条看点各一句；放不下第二条时只写第一条（不再堆「降价 3 · 涨价 3」这类统计） */
export function buildDigest(highlights: readonly Highlight[]): string {
  const [a, b] = highlights;
  if (!a) return "今天的 AI 模型价格变动";
  const two = b ? `${a.short}。${b.short}。` : `${a.short}。`;
  return truncate(two.length <= MAX_DIGEST_LENGTH ? two : `${a.short}。`, MAX_DIGEST_LENGTH);
}
