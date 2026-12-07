/**
 * 公众号文章共用的类型、配色和排版积木（日报、周报、专题共用）。
 * 正文只用内联样式；块用 section、文字用 p / span（公众号会过滤 class、style 标签和 flex 以外的大部分布局）。
 */
import {
  convertCurrency,
  formatPct,
  formatMediaPrice,
  formatPrice,
  type ChangeEvent,
  type Currency,
  type MediaKind,
  type MediaOffering,
  type MediaUnit,
  type Offering,
} from "@aipb/shared";
import { escapeHtml } from "./format";

/** 公众号标题上限 64 字节，按 32 个字符截断 */
export const MAX_TITLE_LENGTH = 32;
/** 摘要上限 120 字节，按 54 个字符截断 */
export const MAX_DIGEST_LENGTH = 54;
export const MAX_ROWS_PER_SECTION = 8;

export const OFFICIAL_PLATFORMS: ReadonlySet<string> = new Set(["official", "official-cn"]);
export const EXCLUDED_PLATFORMS: ReadonlySet<string> = new Set(["openrouter"]);
const PRICE_FIELDS = ["input", "output"] as const;
export const COLOR = {
  text: "#1f2328",
  muted: "#8a8f98",
  card: "#f6f7f9",
  border: "#e5e7eb",
  new: "#2563eb",
  newBg: "#eaf1fe",
  down: "#16a34a",
  downBg: "#e7f6ec",
  up: "#dc2626",
  upBg: "#fdecec",
  removed: "#6b7280",
  removedBg: "#eef0f3",
} as const;

export interface PricePair {
  readonly input: number | null;
  readonly output: number | null;
  readonly currency: Currency;
}

export interface ArticleContext {
  /** 1 美元兑多少人民币；null = 没有汇率，按原币种显示 */
  readonly usdCny: number | null;
  readonly vendorName: (id: string) => string;
  readonly platformName: (id: string) => string;
  /** 新模型事件不带价格，从当天的报价里补 */
  readonly priceOf: (offeringId: string) => PricePair | null;
  /** 视频/图像新模型的价格（按秒 / 按张），取自 media/latest.json */
  readonly mediaPriceOf?: (offeringId: string) => MediaPrice | null;
  /** 同一模型的官方价（国内站优先），用来和第三方平台的价格比较 */
  readonly officialPriceOf?: (modelSlug: string) => PricePair | null;
  /** 当天全部报价（省钱建议用） */
  readonly offerings?: readonly Offering[];
  readonly mediaOfferings?: readonly MediaOffering[];
}

export interface MediaPrice {
  /** 默认档的生成价 */
  readonly output: number | null;
  readonly currency: Currency;
  readonly unit: MediaUnit;
  readonly kind: MediaKind;
  /** 有多档时的最低价、最高价 */
  readonly range: readonly [number, number] | null;
}

/** 封面图上的文字（日报、周报带；没有时用固定封面） */
export interface CoverText {
  readonly kicker: string;
  readonly headline: string;
  readonly sub: string;
}

export interface WechatArticle {
  readonly title: string;
  readonly digest: string;
  readonly html: string;
  /** 「阅读原文」链接 */
  readonly contentSourceUrl: string;
  readonly cover?: CoverText;
}

export const isOfficial = (e: ChangeEvent): boolean => OFFICIAL_PLATFORMS.has(e.platform);

/** 事件里涨跌幅绝对值最大的一项 */
export function maxPct(e: ChangeEvent): number {
  return Math.max(0, ...e.fields.map((f) => Math.abs(f.pct ?? 0)));
}

export function byImportance(a: ChangeEvent, b: ChangeEvent): number {
  return Number(isOfficial(b)) - Number(isOfficial(a)) || maxPct(b) - maxPct(a);
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function shortDate(date: string): string {
  const [, month = "", day = ""] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

/** 正文排版：只用内联样式；块用 section、文字用 p / span（公众号会过滤 class、style 标签和 flex 以外的大部分布局） */
export const FONT = "-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',sans-serif";

export const pill = (text: string, color: string, bg: string): string =>
  `<span style="display:inline-block;padding:0 6px;margin-left:6px;border-radius:4px;font-size:12px;line-height:20px;font-weight:600;color:${color};background:${bg};">${text}</span>`;

export function card(name: string, meta: string, lines: readonly string[]): string {
  const body = lines
    .map(
      (l) =>
        `<p style="margin:6px 0 0;font-size:14px;line-height:1.6;color:${COLOR.text};">${l}</p>`,
    )
    .join("");
  return `<section style="background:${COLOR.card};border-radius:10px;padding:12px 14px;margin:0 0 10px;"><p style="margin:0;font-size:16px;line-height:1.4;font-weight:600;color:${COLOR.text};">${escapeHtml(name)}</p><p style="margin:2px 0 0;font-size:12px;line-height:1.5;color:${COLOR.muted};">${escapeHtml(meta)}</p>${body}</section>`;
}

export function heading(title: string, count: number, color: string, bg: string): string {
  return `<section style="margin:28px 0 12px;"><span style="display:inline-block;width:4px;height:18px;border-radius:2px;background:${color};vertical-align:middle;margin-right:8px;"></span><span style="font-size:18px;font-weight:700;color:${COLOR.text};vertical-align:middle;">${title}</span>${pill(String(count), color, bg)}</section>`;
}

/** 有汇率时换算成人民币，否则按原币种 */
/**
 * 人民币写成口语：6.67 元、2 元、0.27 元；不到 1 毛写成分（3.2 分）；100 元以上取整。
 * 读者在手机上扫一眼就懂，比「¥0.0316」「¥2.00」少一层换算。
 */
export function yuan(value: number | null): string {
  if (value === null) return "—";
  if (value === 0) return "免费";
  if (value >= 100) return `${Math.round(value)} 元`;
  if (value >= 0.1) return `${Number(value.toFixed(2))} 元`;
  return `${Number((value * 100).toPrecision(2))} 分`;
}

/** 有汇率（或本来就是人民币）时写成口语人民币，否则按原币种 */
export function money(value: number | null, currency: Currency, usdCny: number | null): string {
  if (currency === "CNY") return yuan(value);
  if (usdCny === null) return formatPrice(value, currency);
  return yuan(convertCurrency(value, currency, "CNY", usdCny));
}

const MEDIA_UNIT_WORD: Readonly<Record<MediaUnit, string>> = {
  per_image: "一张",
  per_second: "一秒",
};

/** 视频/图像价格：换算成人民币后带单位（3.2 分一张、0.5 元一秒） */
export function mediaMoney(
  value: number | null,
  currency: Currency,
  unit: MediaUnit,
  usdCny: number | null,
): string {
  if (currency !== "CNY" && usdCny === null) return formatMediaPrice(value, currency, unit);
  const cny = currency === "CNY" ? value : convertCurrency(value, currency, "CNY", usdCny ?? 1);
  return value === null || value === 0 ? yuan(cny) : `${yuan(cny)}${MEDIA_UNIT_WORD[unit]}`;
}

/** 混合价（3 份输入 + 1 份输出），换算成人民币；缺价格时为 null */
export function blendedCny(price: PricePair, usdCny: number | null): number | null {
  if (price.input === null || price.output === null) return null;
  const value = (price.input * 3 + price.output) / 4;
  if (price.currency === "CNY") return value;
  return usdCny === null ? null : convertCurrency(value, price.currency, "CNY", usdCny);
}

export const muted = (text: string): string => `<span style="color:${COLOR.muted};">${text}</span>`;

const FIELD_LABEL: Readonly<Record<string, string>> = { input: "输入", output: "输出" };
/** 视频/图像：input = 每张输入参考图，output = 生成价 */
const MEDIA_FIELD_LABEL: Readonly<Record<string, string>> = { input: "输入图", output: "生成" };

/** unit 有值时是视频/图像变动，价格带单位（输入参考图总是按张） */
export function changeLines(
  e: ChangeEvent,
  usdCny: number | null,
  unit?: MediaUnit,
): readonly string[] {
  const fields = e.fields.filter((f) => (PRICE_FIELDS as readonly string[]).includes(f.field));
  const shown = fields.length > 0 ? fields : e.fields.filter((f) => f.field !== "contextWindow");
  return shown.map((f) => {
    const label = (unit ? MEDIA_FIELD_LABEL : FIELD_LABEL)[f.field] ?? "缓存";
    const fmt = (v: number | null): string =>
      unit
        ? mediaMoney(v, e.currency, f.field === "input" ? "per_image" : unit, usdCny)
        : money(v, e.currency, usdCny);
    const down = (f.pct ?? 0) < 0;
    return `${muted(label)}&nbsp; <span style="color:${COLOR.muted};text-decoration:line-through;">${fmt(f.old)}</span> → <strong>${fmt(f.new)}</strong>${pill(formatPct(f.pct), down ? COLOR.down : COLOR.up, down ? COLOR.downBg : COLOR.upBg)}`;
  });
}

export function priceText(price: PricePair | null, usdCny: number | null): string {
  if (!price) return muted("价格见网站");
  return `${muted("输入")} ${money(price.input, price.currency, usdCny)}&nbsp;&nbsp;${muted("输出")} ${money(price.output, price.currency, usdCny)}`;
}

/** 同一厂商、同名的新模型合并成一组（多个平台同时上线） */
export interface ModelGroup {
  readonly first: ChangeEvent;
  readonly events: readonly ChangeEvent[];
}

export function groupModels(events: readonly ChangeEvent[]): readonly ModelGroup[] {
  const groups = new Map<string, ChangeEvent[]>();
  for (const e of events) {
    const key = `${e.vendor}|${e.displayName}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups.values()].map((list) => ({ first: list[0] as ChangeEvent, events: list }));
}

/** 价格相同的平台写在一起；全部相同时平台列在名字下面，只写一行价格 */
export function newModelCard(g: ModelGroup, ctx: ArticleContext): string {
  const byPrice = new Map<string, { price: PricePair | null; platforms: string[] }>();
  for (const e of g.events) {
    const price = ctx.priceOf(e.offeringId);
    const key = JSON.stringify(price);
    const entry = byPrice.get(key) ?? { price, platforms: [] };
    byPrice.set(key, { ...entry, platforms: [...entry.platforms, ctx.platformName(e.platform)] });
  }
  const vendor = ctx.vendorName(g.first.vendor);
  const rows = [...byPrice.values()];
  const [only] = rows;
  if (rows.length === 1 && only)
    return card(g.first.displayName, `${vendor} · ${only.platforms.join("、")}`, [
      priceText(only.price, ctx.usdCny),
    ]);
  return card(
    g.first.displayName,
    vendor,
    rows.map((r) => `${escapeHtml(r.platforms.join("、"))}：${priceText(r.price, ctx.usdCny)}`),
  );
}

/** aliases：同一次调价的其它名字（别名、快照版），写在卡片最后一行 */
export function changeCard(
  e: ChangeEvent,
  ctx: ArticleContext,
  aliases: readonly string[] = [],
): string {
  const also =
    aliases.length > 0 ? [muted(`同样调价的还有 ${escapeHtml(aliases.join("、"))}`)] : [];
  return card(e.displayName, `${ctx.vendorName(e.vendor)} · ${ctx.platformName(e.platform)}`, [
    ...changeLines(e, ctx.usdCny),
    ...also,
  ]);
}

export function moreNote(rest: number, unit: string): string {
  return rest > 0
    ? `<p style="font-size:13px;color:${COLOR.muted};margin:4px 0 0;text-align:center;">另有 ${rest} ${unit}，点「阅读原文」查看全部</p>`
    : "";
}

export function cards(items: readonly string[], unit: string): string {
  return `${items.slice(0, MAX_ROWS_PER_SECTION).join("")}${moreNote(items.length - MAX_ROWS_PER_SECTION, unit)}`;
}

export function unitNote(usdCny: number | null): string {
  return usdCny === null
    ? "文本模型的价格都按每百万 tokens 算，币种照各平台原样。"
    : `文本模型的价格都按每百万 tokens 算，美元价按 1 美元 ≈ ${usdCny.toFixed(2)} 元换成了人民币。`;
}

export function footer(): string {
  return `<p style="margin:32px 0 0;font-size:14px;line-height:1.75;color:${COLOR.text};">所有模型的完整价格表、价格走势和费用计算器都在网站上，点左下角「阅读原文」就能看。</p><p style="margin:12px 0 0;font-size:12px;line-height:1.7;color:${COLOR.muted};">价格每天从各家官网和平台自动抓取，以官网为准。</p>`;
}
