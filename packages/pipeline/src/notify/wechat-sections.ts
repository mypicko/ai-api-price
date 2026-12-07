/**
 * 公众号日报的几个版块：开头「今日看点」、图像/视频、其他平台（第三方，压成一行一条）、官方下架。
 */
import { formatPct, type ChangeEvent, type MediaUnit } from "@aipb/shared";
import { escapeHtml } from "./format";
import type { Highlight } from "./wechat-highlights";
import {
  type ArticleContext,
  card,
  changeLines,
  COLOR,
  groupModels,
  maxPct,
  mediaMoney,
  type MediaPrice,
  moreNote,
  muted,
  pill,
  priceText,
  unitNote,
} from "./wechat-ui";

export const MAX_OTHER_ROWS = 10;
export const MAX_MEDIA_CARDS = 6;

const chip = (text: string, color: string, bg: string): string =>
  `<span style="display:inline-block;margin:0 6px 6px 0;padding:2px 8px;border-radius:4px;font-size:13px;line-height:1.6;color:${color};background:${bg};">${escapeHtml(text)}</span>`;

/** 后面几句看点前面加的连接词，读起来像一段话，而不是编号清单 */
const CONNECTORS = ["", "另外，", "还有，"] as const;

/** 开头导语：日期一行 + 两三句话说今天最值得知道的事；不用「今日看点」框、编号和统计数字 */
export function intro(
  date: string,
  highlights: readonly Highlight[],
  usdCny: number | null,
): string {
  const [, month = "", day = ""] = date.split("-");
  const lines = highlights
    .map(
      (h, i) =>
        `<p style="margin:${i === 0 ? 10 : 8}px 0 0;font-size:16px;line-height:1.8;color:${COLOR.text};">${CONNECTORS[i] ?? ""}${h.line}</p>`,
    )
    .join("");
  return `<p style="margin:0;font-size:13px;color:${COLOR.muted};">${Number(month)} 月 ${Number(day)} 日 · AI 模型 API 价格日报</p>${lines}<p style="margin:10px 0 0;font-size:12px;line-height:1.6;color:${COLOR.muted};">${unitNote(usdCny)}</p>`;
}

function mediaPriceLine(p: MediaPrice | null, usdCny: number | null): string {
  if (!p) return muted("价格见网站");
  const main = `${muted("默认")} ${mediaMoney(p.output, p.currency, p.unit, usdCny)}`;
  if (!p.range) return main;
  const [lo, hi] = p.range;
  const top = `，画质越高、尺寸越大越贵，最贵 ${mediaMoney(hi, p.currency, p.unit, usdCny)}`;
  // 默认档就是最低档时不再重复写最低价
  const bottom = lo === p.output ? "" : `，最便宜 ${mediaMoney(lo, p.currency, p.unit, usdCny)}`;
  return `${main}${muted(`${bottom}${top}`)}`;
}

/** 同一厂商、同价的视频/图像新模型合成一张卡（一个系列常常一次上好几个） */
function mediaNewCards(events: readonly ChangeEvent[], ctx: ArticleContext): readonly string[] {
  const groups = new Map<string, { price: MediaPrice | null; list: ChangeEvent[] }>();
  for (const e of events) {
    const price = ctx.mediaPriceOf?.(e.offeringId) ?? null;
    const key = `${e.vendor}|${e.platform}|${JSON.stringify(price)}`;
    const entry = groups.get(key) ?? { price, list: [] };
    groups.set(key, { ...entry, list: [...entry.list, e] });
  }
  return [...groups.values()].map(({ price, list }) => {
    const first = list[0] as ChangeEvent;
    const meta = `${ctx.vendorName(first.vendor)} · ${ctx.platformName(first.platform)}`;
    if (list.length === 1)
      return card(first.displayName, meta, [mediaPriceLine(price, ctx.usdCny)]);
    return card(`${first.displayName} 等 ${list.length} 款`, meta, [
      mediaPriceLine(price, ctx.usdCny),
      list.map((e) => chip(e.displayName, COLOR.text, "#fff")).join(""),
    ]);
  });
}

export function mediaSection(
  events: readonly ChangeEvent[],
  units: Readonly<Record<string, MediaUnit>>,
  ctx: ArticleContext,
): string {
  const added = mediaNewCards(
    events.filter((e) => e.type === "new_model"),
    ctx,
  );
  const changed = events
    .filter((e) => e.type === "price_down" || e.type === "price_up")
    .map((e) =>
      card(
        e.displayName,
        `${ctx.vendorName(e.vendor)} · ${ctx.platformName(e.platform)}`,
        changeLines(e, ctx.usdCny, units[e.offeringId] ?? "per_image"),
      ),
    );
  const items = [...added, ...changed];
  return `${items.slice(0, MAX_MEDIA_CARDS).join("")}${moreNote(items.length - MAX_MEDIA_CARDS, "条")}`;
}

/** 官方下架（文本 + 视频/图像）用小标签列出 */
export function removedChips(
  events: readonly ChangeEvent[],
  ctx: ArticleContext,
  max: number,
): string {
  const chips = events
    .slice(0, max)
    .map((e) =>
      chip(`${e.displayName} · ${ctx.vendorName(e.vendor)}`, COLOR.removed, COLOR.removedBg),
    )
    .join("");
  return `<section>${chips}</section>${moreNote(events.length - max, "个")}`;
}

function otherRow(name: string, meta: string, tag: string, detail: string): string {
  return `<p style="margin:0;padding:9px 0;border-bottom:1px solid ${COLOR.border};font-size:14px;line-height:1.6;color:${COLOR.text};"><strong>${escapeHtml(name)}</strong> ${muted(`· ${escapeHtml(meta)}`)}${tag}<br/>${detail}</p>`;
}

/** 第三方平台：新上线（同名合并）和涨降价，每条一行，按幅度排序 */
export function othersSection(events: readonly ChangeEvent[], ctx: ArticleContext): string {
  const added = groupModels(events.filter((e) => e.type === "new_model")).map((g) =>
    otherRow(
      g.first.displayName,
      g.events.map((e) => ctx.platformName(e.platform)).join("、"),
      pill("新上线", COLOR.new, COLOR.newBg),
      priceText(ctx.priceOf(g.first.offeringId), ctx.usdCny),
    ),
  );
  const changed = events
    .filter((e) => e.type === "price_down" || e.type === "price_up")
    .toSorted((a, b) => maxPct(b) - maxPct(a))
    .map((e) => {
      const down = e.type === "price_down";
      const pct = formatPct(down ? -maxPct(e) : maxPct(e));
      return otherRow(
        e.displayName,
        ctx.platformName(e.platform),
        pill(pct, down ? COLOR.down : COLOR.up, down ? COLOR.downBg : COLOR.upBg),
        priceText(ctx.priceOf(e.offeringId), ctx.usdCny),
      );
    });
  const rows = [...changed, ...added];
  return `<p style="margin:0 0 4px;font-size:12px;line-height:1.6;color:${COLOR.muted};">这些是转售平台自己的价格，不是厂商官方调价。</p><section>${rows.slice(0, MAX_OTHER_ROWS).join("")}</section>${moreNote(rows.length - MAX_OTHER_ROWS, "条")}`;
}
