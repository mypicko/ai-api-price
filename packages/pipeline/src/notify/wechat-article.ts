/**
 * 公众号日报文章：把当天的价格变动排成一篇给读者看的图文（与飞书运维日报不同，不含告警、隔离区）。
 * - 只有官方变动（官方文本模型新上线 / 涨降价 / 下架，或官方视频/图像变动）的日子才发；
 *   只有第三方平台小变动的日子不发，留给周报汇总（DEV_DOCUMENT §3.24）
 * - 标题、摘要、开头导语、封面文字都来自看点（wechat-highlights.ts）：官方优先，第三方写明平台
 * - 版式：开头导语（两三句话）→ 新模型 → 图像和视频 → 官方降价 → 官方涨价 → 官方下架 → 第三方平台（一行一条）
 *   → 顺便说一句（省钱建议）→ 页脚；每条一张浅灰卡片，不用表格，手机上不挤
 * - 文案按人说话的口气写：价格写成「6.67 元」「3.2 分一张」，不堆统计数字，正文不加粗
 * - 不收录 OpenRouter 聚合价：它取最便宜那家服务商、天天波动（DEV §3.5 V9）
 * - 价格一律换算成人民币显示（开头注明汇率）；没有汇率时按原币种
 * - 正文只用内联样式，不放脚本和链接（公众号正文外链点不了），网站地址放「阅读原文」
 */
import type { ChangeEvent } from "@aipb/shared";
import type { DailyReport } from "./types";
import {
  buildDigest,
  buildHighlights,
  buildTitle,
  type DailyEvents,
  MAX_HIGHLIGHTS,
} from "./wechat-highlights";
import { intro, mediaSection, othersSection, removedChips } from "./wechat-sections";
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
  truncate,
  type WechatArticle,
} from "./wechat-ui";

export * from "./wechat-ui";

/** 封面底行和网址同一行，太长会挤到一起 */
const COVER_SUB_LENGTH = 26;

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
  return {
    added: of("new_model"),
    down: of("price_down"),
    up: of("price_up"),
    removed: of("removed"),
    media,
    mediaUnits: unitsOf(media, report, ctx),
    others: text.filter((e) => !isOfficial(e) && e.type !== "removed"),
  };
}

function body(ev: DailyEvents, ctx: ArticleContext): string {
  const models = groupModels(ev.added);
  const media = ev.media.filter((e) => e.type !== "removed");
  const removed = [...ev.removed, ...ev.media.filter((e) => e.type === "removed")];
  const section = (show: boolean, html: () => string): string => (show ? html() : "");
  return [
    section(
      models.length > 0,
      () =>
        heading("新模型", models.length, COLOR.new, COLOR.newBg) +
        cards(
          models.map((g) => newModelCard(g, ctx)),
          "个",
        ),
    ),
    section(
      media.length > 0,
      () =>
        heading("图像和视频", media.length, COLOR.new, COLOR.newBg) +
        mediaSection(media, ev.mediaUnits, ctx),
    ),
    section(
      ev.down.length > 0,
      () =>
        heading("官方降价", ev.down.length, COLOR.down, COLOR.downBg) +
        cards(
          ev.down.map((e) => changeCard(e, ctx)),
          "条",
        ),
    ),
    section(
      ev.up.length > 0,
      () =>
        heading("官方涨价", ev.up.length, COLOR.up, COLOR.upBg) +
        cards(
          ev.up.map((e) => changeCard(e, ctx)),
          "条",
        ),
    ),
    section(
      removed.length > 0,
      () =>
        heading("官方下架", removed.length, COLOR.removed, COLOR.removedBg) +
        removedChips(removed, ctx, MAX_ROWS_PER_SECTION),
    ),
    section(
      ev.others.length > 0,
      () =>
        heading("第三方平台", ev.others.length, COLOR.removed, COLOR.removedBg) +
        othersSection(ev.others, ctx),
    ),
  ].join("");
}

const officialCount = (ev: DailyEvents): number =>
  ev.added.length + ev.down.length + ev.up.length + ev.removed.length + ev.media.length;

export function buildWechatArticle(report: DailyReport, ctx: ArticleContext): WechatArticle | null {
  const ev = classifyEvents(report, ctx);
  if (officialCount(ev) === 0) return null;

  const highlights = buildHighlights(ev, ctx).slice(0, MAX_HIGHLIGHTS);
  const tip = savingsTip(report.date, ctx);
  const top = highlights[0];
  return {
    title: buildTitle(report.date, top),
    digest: buildDigest(highlights),
    html: `<section style="font-family:${FONT};color:${COLOR.text};">${intro(report.date, highlights, ctx.usdCny)}${body(ev, ctx)}${tip ? tipSection(tip) : ""}${footer()}</section>`,
    contentSourceUrl: `${report.siteUrl}/changes/wechat/`,
    cover: {
      kicker: `AI 价格日报 · ${shortDate(report.date)}`,
      headline: top?.short ?? "今天的 AI 模型价格变动",
      // 封面底行放第二件事，没有就写一句固定的话，不放统计数字
      sub: truncate(highlights[1]?.short ?? "每天更新的 AI 模型 API 价格", COVER_SUB_LENGTH),
    },
  };
}
