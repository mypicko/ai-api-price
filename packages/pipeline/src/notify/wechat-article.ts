/**
 * 公众号日报文章：把当天的价格变动排成一篇给读者看的图文（与飞书运维日报不同，不含告警、隔离区）。
 * - 只有官方变动（官方文本模型新上线 / 涨降价 / 下架，或官方视频/图像变动）的日子才发；
 *   只有第三方平台小变动的日子不发，留给周报汇总（DEV_DOCUMENT §3.24）
 * - 不重复：标题写第一件事，封面大字写第一件、底行写第二件；摘要留空；
 *   正文直接进各小节（不再有导语和日期行）
 * - 版式：标题那件事所在的小节排第一，其余按 新模型 → 图像和视频 → 官方降价 → 官方涨价 → 官方下架
 *   → 第三方平台（一行一条，比官方便宜的标出来）；然后是顺便说一句（省钱建议）→ 价格单位 → 页脚
 * - 文案按人说话的口气写：价格写成「6.67 元」「3.2 分一张」，不堆统计数字，正文不加粗
 * - 不收录 OpenRouter 聚合价：它取最便宜那家服务商、天天波动（DEV §3.5 V9）
 * - 价格一律换算成人民币显示（文末注明汇率）；没有汇率时按原币种
 * - 正文只用内联样式，不放脚本和链接（公众号正文外链点不了），网站地址放「阅读原文」
 */
import type { ChangeEvent } from "@aipb/shared";
import type { DailyReport } from "./types";
import { collapseAll } from "./wechat-aliases";
import {
  buildHighlights,
  buildTitle,
  type DailyEvents,
  type Highlight,
  type SectionId,
} from "./wechat-highlights";
import { mediaSection, othersSection, removedChips } from "./wechat-sections";
import { savingsTip, tipSection } from "./wechat-tip";
import {
  type ArticleContext,
  byImportance,
  cards,
  changeCard,
  COLOR,
  EXCLUDED_PLATFORMS,
  FONT,
  footer,
  groupModels,
  heading,
  isOfficial,
  MAX_ROWS_PER_SECTION,
  newModelCard,
  shortDate,
  unitNote,
  type WechatArticle,
} from "./wechat-ui";

export * from "./wechat-ui";

/** 封面底行和网址同一行，太长会挤到一起 */
const COVER_SUB_LENGTH = 32;
const COVER_SUB_DEFAULT = "每天更新的 AI 模型 API 价格";

/** 封面底行写第二件事；放不下时不截成半句，改写固定的话 */
export function coverSub(second: Highlight | undefined, fallback = COVER_SUB_DEFAULT): string {
  return second && second.short.length <= COVER_SUB_LENGTH ? second.short : fallback;
}

const SHOWN_TYPES: ReadonlySet<ChangeEvent["type"]> = new Set([
  "new_model",
  "price_down",
  "price_up",
  "removed",
]);

const keep = (e: ChangeEvent): boolean =>
  SHOWN_TYPES.has(e.type) && !EXCLUDED_PLATFORMS.has(e.platform);

/** 视频/图像的计价单位：每日任务的报告里带；本地预览 / 补发草稿时从当天报价里查 */
function unitsOf(
  events: readonly ChangeEvent[],
  report: DailyReport,
  ctx: ArticleContext,
): DailyEvents["mediaUnits"] {
  return Object.fromEntries(
    events.map((e) => [
      e.offeringId,
      report.mediaUnits?.[e.offeringId] ?? ctx.mediaPriceOf?.(e.offeringId)?.unit ?? "per_image",
    ]),
  );
}

export function classifyEvents(report: DailyReport, ctx: ArticleContext): DailyEvents {
  const text = report.changes.filter(keep).toSorted(byImportance);
  const official = text.filter(isOfficial);
  const of = (type: ChangeEvent["type"]) => official.filter((e) => e.type === type);
  const media = (report.mediaChanges ?? [])
    .filter((e) => keep(e) && isOfficial(e))
    .toSorted(byImportance);
  const {
    lists: [down = [], up = [], others = []],
    aliases,
  } = collapseAll([
    of("price_down"),
    of("price_up"),
    text.filter((e) => !isOfficial(e) && e.type !== "removed"),
  ]);
  return {
    added: of("new_model"),
    down,
    up,
    removed: of("removed"),
    media,
    mediaUnits: unitsOf(media, report, ctx),
    others,
    aliases,
  };
}

export interface Section {
  readonly id: SectionId;
  readonly html: string;
}

/** 正文各小节（日报、周报共用），默认顺序：新模型 → 图像和视频 → 官方降价 → 官方涨价 → 官方下架 → 第三方平台 */
export function buildSections(ev: DailyEvents, ctx: ArticleContext): readonly Section[] {
  const aliasesOf = (e: ChangeEvent): readonly string[] => ev.aliases?.[e.id] ?? [];
  const models = groupModels(ev.added);
  const media = ev.media.filter((e) => e.type !== "removed");
  const removed = [...ev.removed, ...ev.media.filter((e) => e.type === "removed")];
  const all: readonly (Section | null)[] = [
    models.length > 0
      ? {
          id: "new",
          html:
            heading("新模型", models.length, COLOR.new, COLOR.newBg) +
            cards(
              models.map((g) => newModelCard(g, ctx)),
              "个",
            ),
        }
      : null,
    media.length > 0
      ? {
          id: "media",
          html:
            heading("图像和视频", media.length, COLOR.new, COLOR.newBg) +
            mediaSection(media, ev.mediaUnits, ctx),
        }
      : null,
    ev.down.length > 0
      ? {
          id: "down",
          html:
            heading("官方降价", ev.down.length, COLOR.down, COLOR.downBg) +
            cards(
              ev.down.map((e) => changeCard(e, ctx, aliasesOf(e))),
              "条",
            ),
        }
      : null,
    ev.up.length > 0
      ? {
          id: "up",
          html:
            heading("官方涨价", ev.up.length, COLOR.up, COLOR.upBg) +
            cards(
              ev.up.map((e) => changeCard(e, ctx, aliasesOf(e))),
              "条",
            ),
        }
      : null,
    removed.length > 0
      ? {
          id: "removed",
          html:
            heading("官方下架", removed.length, COLOR.removed, COLOR.removedBg) +
            removedChips(removed, ctx, MAX_ROWS_PER_SECTION),
        }
      : null,
    ev.others.length > 0
      ? {
          id: "others",
          html:
            heading("第三方平台", ev.others.length, COLOR.removed, COLOR.removedBg) +
            othersSection(ev.others, ctx, ev.aliases),
        }
      : null,
  ];
  return all.filter((x): x is Section => x !== null);
}

/** 标题说的那件事所在的小节排第一，读者点进来先看到它；其余保持默认顺序 */
export function orderSections(
  list: readonly Section[],
  top: Highlight | undefined,
): readonly Section[] {
  if (!top) return list;
  return [...list.filter((x) => x.id === top.section), ...list.filter((x) => x.id !== top.section)];
}

const officialCount = (ev: DailyEvents): number =>
  ev.added.length + ev.down.length + ev.up.length + ev.removed.length + ev.media.length;

export function buildWechatArticle(report: DailyReport, ctx: ArticleContext): WechatArticle | null {
  const ev = classifyEvents(report, ctx);
  if (officialCount(ev) === 0) return null;

  const highlights = buildHighlights(ev, ctx);
  const [top, second] = highlights;
  const tip = savingsTip(report.date, ctx);
  const body = orderSections(buildSections(ev, ctx), top)
    .map((x) => x.html)
    .join("");
  return {
    title: buildTitle(report.date, top),
    // 摘要留空：同一件事不在标题、封面、摘要里重复说（公众号会自动抓正文开头 54 字填上）
    digest: "",
    html: `<section style="font-family:${FONT};color:${COLOR.text};">${body}${tip ? tipSection(tip) : ""}<p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:${COLOR.muted};">${unitNote(ctx.usdCny)}</p>${footer()}</section>`,
    contentSourceUrl: `${report.siteUrl}/changes/wechat/`,
    // 封面大字写当天第一件事，底行写第二件
    cover: {
      kicker: `AI 价格日报 · ${shortDate(report.date)}`,
      headline: top?.short ?? "今天的 AI 模型价格变动",
      sub: coverSub(second),
    },
  };
}
