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
const KIND_LABEL = { image: "图像", video: "视频" } as const;

export interface Stat {
  readonly label: string;
  readonly count: number;
}

const chip = (text: string, color: string, bg: string): string =>
  `<span style="display:inline-block;margin:0 6px 6px 0;padding:2px 8px;border-radius:4px;font-size:13px;line-height:1.6;color:${color};background:${bg};">${escapeHtml(text)}</span>`;

export function intro(
  date: string,
  highlights: readonly Highlight[],
  stats: readonly Stat[],
  usdCny: number | null,
): string {
  const [, month = "", day = ""] = date.split("-");
  const lines = highlights
    .map(
      (h, i) =>
        `<p style="margin:${i === 0 ? 0 : 10}px 0 0;font-size:15px;line-height:1.7;color:${COLOR.text};"><span style="display:inline-block;width:20px;height:20px;margin-right:6px;border-radius:10px;background:${COLOR.new};color:#fff;font-size:12px;line-height:20px;text-align:center;font-weight:700;">${i + 1}</span>${h.line}</p>`,
    )
    .join("");
  const counts = stats
    .filter((s) => s.count > 0)
    .map((s) => `${s.label} ${s.count}`)
    .join(" · ");
  return `<section style="background:linear-gradient(135deg,#eef4ff 0%,#f8faff 100%);border-radius:12px;padding:16px;"><p style="margin:0;font-size:12px;letter-spacing:1px;color:${COLOR.new};font-weight:600;">AI 模型 API 价格日报 · ${Number(month)} 月 ${Number(day)} 日</p><p style="margin:4px 0 12px;font-size:20px;font-weight:700;color:${COLOR.text};">今日看点</p>${lines}<p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:${COLOR.muted};">${escapeHtml(counts)}</p></section><p style="margin:10px 0 0;font-size:12px;line-height:1.6;color:${COLOR.muted};">${unitNote(usdCny)}</p>`;
}

function mediaPriceLine(p: MediaPrice | null, usdCny: number | null): string {
  if (!p) return muted("价格见网站");
  const main = `${muted("生成")} <strong>${mediaMoney(p.output, p.currency, p.unit, usdCny)}</strong>`;
  if (!p.range) return main;
  const [lo, hi] = p.range;
  return `${main}&nbsp;&nbsp;${muted(`按画质 / 尺寸 ${mediaMoney(lo, p.currency, p.unit, usdCny)} ~ ${mediaMoney(hi, p.currency, p.unit, usdCny)}`)}`;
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
    const kind = KIND_LABEL[price?.kind ?? "image"];
    return card(`${list.length} 款${kind}模型，同价`, meta, [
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
  return `<p style="margin:0 0 4px;font-size:12px;line-height:1.6;color:${COLOR.muted};">第三方转售平台的报价，和厂商官方价无关；价格为变动后的现价。</p><section>${rows.slice(0, MAX_OTHER_ROWS).join("")}</section>${moreNote(rows.length - MAX_OTHER_ROWS, "条")}`;
}
