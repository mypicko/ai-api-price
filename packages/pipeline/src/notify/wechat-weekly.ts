/**
 * 公众号周报（DEV_DOCUMENT §3.31）：每周一汇总上周一到上周日的价格变动，外加「国内最便宜的大模型」排行。
 * - 写法和日报一样（wechat-article.ts）：标题和封面写这周最大的事，摘要留空，不放统计卡；
 *   小节、看点打分、卡片全部和日报共用，官方和第三方分开，同一次调价的别名合成一张卡
 * - 同一报价一周内多次变价合并成「周初价 → 周末价」，来回变动抵消的不算
 * - 新模型只列官方（国内 / 国际）首发，同名多平台合并；视频/图像单独一节；不收 OpenRouter 聚合价
 * - 排行：国内站官方（official-cn）、在售、文本、非免费、人民币报价，按 (3×输入 + 输出) / 4 的混合价升序；
 *   去掉 OCR / 翻译 / 向量 / 语音等专用模型，带日期的快照版与主版本同价时只留主版本
 * - 一周没有变动也照常出（只有排行），排行也为空时返回 null
 */
import type { ChangeEvent, ChangeField, Offering } from "@aipb/shared";
import { escapeHtml } from "./format";
import { collapseAll } from "./wechat-aliases";
import {
  type ArticleContext,
  buildSections,
  byImportance,
  COLOR,
  coverSub,
  EXCLUDED_PLATFORMS,
  FONT,
  footer,
  heading,
  isOfficial,
  muted,
  orderSections,
  priceText,
  shortDate,
  unitNote,
  type WechatArticle,
} from "./wechat-article";
import { buildHighlights, type DailyEvents, fitTitle, type Highlight } from "./wechat-highlights";
import { cheapestCn } from "./wechat-ranking";

export { cheapestCn, RANKING_SIZE } from "./wechat-ranking";
const DAY_MS = 86_400_000;
const PRICE_FIELDS: ReadonlySet<string> = new Set(["input", "output", "cacheRead", "cacheWrite"]);

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** 运行日（北京时间）→ 上周一到上周日 */
export function weekRange(runDate: string): { readonly start: string; readonly end: string } {
  const weekday = new Date(`${runDate}T00:00:00Z`).getUTCDay(); // 0 = 周日
  const sinceMonday = (weekday + 6) % 7;
  const start = addDays(runDate, -sinceMonday - 7);
  return { start, end: addDays(start, 6) };
}

/** 合并一周内同一报价的多次变价：每个字段取最早的旧值和最晚的新值 */
export function mergeWeekChanges(events: readonly ChangeEvent[]): readonly ChangeEvent[] {
  const byOffering = new Map<string, ChangeEvent[]>();
  for (const e of events.filter((x) => x.type === "price_down" || x.type === "price_up"))
    byOffering.set(e.offeringId, [...(byOffering.get(e.offeringId) ?? []), e]);
  return [...byOffering.values()].flatMap((list) => {
    const sorted = list.toSorted((a, b) => a.id.localeCompare(b.id));
    const fields = new Map<string, ChangeField>();
    for (const e of sorted)
      for (const fd of e.fields.filter((x) => PRICE_FIELDS.has(x.field))) {
        const prev = fields.get(fd.field);
        fields.set(fd.field, { ...fd, old: prev ? prev.old : fd.old });
      }
    const net = [...fields.values()]
      .filter((fd) => fd.old !== fd.new)
      .map((fd) => ({
        ...fd,
        pct: fd.old && fd.new !== null ? (fd.new - fd.old) / fd.old : null,
      }));
    const last = sorted[sorted.length - 1];
    if (!last || net.length === 0) return [];
    const main = net.find((fd) => fd.field === "input") ?? net[0];
    const type = (main?.new ?? 0) < (main?.old ?? 0) ? "price_down" : "price_up";
    return [{ ...last, type, fields: net }];
  });
}

function rankingSection(list: readonly Offering[], ctx: ArticleContext): string {
  const rows = list
    .map(
      (o, i) =>
        `<p style="margin:0;padding:9px 0;border-bottom:1px solid ${COLOR.border};font-size:14px;line-height:1.5;color:${COLOR.text};"><span style="display:inline-block;width:22px;font-weight:600;color:${i < 3 ? COLOR.up : COLOR.muted};">${i + 1}</span>${escapeHtml(o.displayName)} ${muted(`· ${escapeHtml(ctx.vendorName(o.vendor))}`)}<br/><span style="display:inline-block;width:22px;"></span>${priceText(o, ctx.usdCny)}</p>`,
    )
    .join("");
  return `${heading("国内最便宜的大模型", list.length, COLOR.new, COLOR.newBg)}<p style="margin:0 0 6px;font-size:12px;line-height:1.6;color:${COLOR.muted};">各家国内官网的价格，输入按 3 份、输出按 1 份折算后从便宜到贵排，免费的不算。</p><section>${rows}</section>`;
}

export interface WeeklyInput {
  readonly start: string;
  readonly end: string;
  readonly events: readonly ChangeEvent[];
  /** 这一周的视频/图像变动（data/media/changes） */
  readonly mediaEvents?: readonly ChangeEvent[];
  readonly offerings: readonly Offering[];
  readonly siteUrl: string;
}

const keep = (e: ChangeEvent): boolean => !EXCLUDED_PLATFORMS.has(e.platform);
const isType =
  (...types: readonly ChangeEvent["type"][]) =>
  (e: ChangeEvent): boolean =>
    types.includes(e.type);

/** 一周的变动按日报的分法归类；涨降价先合并成「周初价 → 周末价」，再合并同一次调价的别名 */
export function classifyWeek(input: WeeklyInput, ctx: ArticleContext): DailyEvents {
  const text = input.events.filter(keep);
  const official = text.filter(isOfficial);
  const merged = mergeWeekChanges(text).toSorted(byImportance);
  const officialMedia = (input.mediaEvents ?? []).filter((e) => keep(e) && isOfficial(e));
  const media = [
    ...officialMedia.filter(isType("new_model", "removed")),
    ...mergeWeekChanges(officialMedia),
  ].toSorted(byImportance);
  const {
    lists: [down = [], up = [], others = []],
    aliases,
  } = collapseAll([
    merged.filter((e) => isOfficial(e) && e.type === "price_down"),
    merged.filter((e) => isOfficial(e) && e.type === "price_up"),
    [
      ...merged.filter((e) => !isOfficial(e)),
      ...text.filter((e) => !isOfficial(e) && e.type === "new_model"),
    ],
  ]);
  return {
    added: official.filter(isType("new_model")).toSorted(byImportance),
    down,
    up,
    removed: official.filter(isType("removed")),
    media,
    mediaUnits: Object.fromEntries(
      media.map((e) => [e.offeringId, ctx.mediaPriceOf?.(e.offeringId)?.unit ?? "per_image"]),
    ),
    others,
    aliases,
  };
}

const COVER_SUB_WEEKLY = "每周一汇总 AI 模型 API 价格";
const RANKING_TITLE = "国内最便宜的大模型排行";

/** 标题：这周最大的事在前，「AI 价格周报 11/30-12/6」在后；放不下时先去掉日期 */
function weeklyTitle(range: string, top: Highlight | undefined): string {
  return fitTitle(top?.titles ?? [RANKING_TITLE], [
    `｜AI 价格周报 ${range}`,
    `｜价格周报 ${range}`,
    "｜AI 价格周报",
    "｜周报",
    "",
  ]);
}

const eventCount = (ev: DailyEvents): number =>
  ev.added.length +
  ev.down.length +
  ev.up.length +
  ev.removed.length +
  ev.media.length +
  ev.others.length;

const QUIET_NOTE = `<p style="margin:0;font-size:14px;line-height:1.75;color:${COLOR.text};">这周各家的价格都没动。</p>`;

export function buildWeeklyArticle(input: WeeklyInput, ctx: ArticleContext): WechatArticle | null {
  const ev = classifyWeek(input, ctx);
  const ranking = cheapestCn(input.offerings);
  if (eventCount(ev) + ranking.length === 0) return null;

  const [top, second] = buildHighlights(ev, ctx);
  const range = `${shortDate(input.start)}-${shortDate(input.end)}`;
  const ordered = orderSections(buildSections(ev, ctx), top);
  // 排行放在官方变动之后、第三方平台之前
  const html = [
    ...ordered.filter((x) => x.id !== "others").map((x) => x.html),
    ranking.length > 0 ? rankingSection(ranking, ctx) : "",
    ...ordered.filter((x) => x.id === "others").map((x) => x.html),
  ].join("");
  return {
    title: weeklyTitle(range, top),
    // 摘要留空：不把标题和正文再说一遍（公众号会自动抓正文开头）
    digest: "",
    html: `<section style="font-family:${FONT};color:${COLOR.text};">${eventCount(ev) === 0 ? QUIET_NOTE : ""}${html}<p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:${COLOR.muted};">${unitNote(ctx.usdCny)}</p>${footer()}</section>`,
    contentSourceUrl: `${input.siteUrl}/changes/wechat/`,
    cover: {
      kicker: `AI 价格周报 · ${range}`,
      headline: top?.short ?? RANKING_TITLE,
      sub: coverSub(second, COVER_SUB_WEEKLY),
    },
  };
}
