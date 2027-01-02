import { goTarget } from "./go";
import { eligible } from "./eligibility";
/**
 * 页面传给交互组件的 props（必须可序列化，STYLE §7.2）。构建时运行。
 */
import type { ChangeEvent, ChangeField, MediaUnit } from "@aipb/shared";
import type { CalcOffering } from "./calculator";
import type { ChartOffering } from "./chart";
import { t } from "./i18n";
import { mediaEventHref } from "./media";
import { isGeneral, live } from "./scenarios";
import type { Locale } from "./locale";
import {
  historyFor,
  pageSlugOf,
  platformName,
  vendorName,
  type ModelInfo,
  type SiteModel,
} from "./site-model";

export interface Option {
  readonly id: string;
  readonly name: string;
  /** 下拉框分组（平台类型：官方 / 聚合平台 / 云平台 / 推理服务商） */
  readonly group?: string;
}

export interface EventView {
  readonly id: string;
  readonly type: ChangeEvent["type"];
  readonly displayName: string;
  readonly modelSlug: string;
  readonly vendor: string;
  readonly vendorName: string;
  readonly platformName: string;
  readonly currency: ChangeEvent["currency"];
  readonly fields: ChangeEvent["fields"];
  readonly detectedAt: string;
  readonly confirmedFromQuarantine: boolean;
  readonly current: { readonly input: number | null; readonly output: number | null } | null;
  /** 视频/图像事件：计价单位（价格按秒 / 按张显示） */
  readonly unit?: MediaUnit;
  /** 视频/图像没有详情页，链接到价格榜对应标签并带上关键字 */
  readonly href?: string;
  /** 汇率（USD→CNY）：页面按顶部币种切换显示，原币种不换算、另一币种加 ≈ */
  readonly usdCny: number;
  /** 「按 1 USD = 7.10 CNY 换算（2026-10-18）」 */
  readonly fxNote: string;
}

/** 「按 1 USD = 7.10 CNY 换算（2026-10-18）」 */
export function fxNote(model: SiteModel, locale: Locale): string {
  return t(locale, "price.converted", { rate: model.usdCny.toFixed(2), date: model.fxDate });
}

/** 有报价的厂商（按名称排序） */
export function vendorOptions(
  model: SiteModel,
  locale: Locale,
  ids?: readonly string[],
): readonly Option[] {
  const used = new Set(ids ?? model.offerings.map((o) => o.vendor));
  return [...used]
    .map((id) => ({ id, name: vendorName(model, id, locale) }))
    .toSorted((a, b) => a.name.localeCompare(b.name, locale === "zh" ? "zh-CN" : "en"));
}

/** 平台按配置文件的顺序 */
const CATEGORY_ORDER = ["official", "aggregator", "cloud", "inference"] as const;

/** 有报价的平台，按类型分组（官方 → 聚合平台 → 云平台 → 推理服务商），组内按配置顺序 */
export function platformOptions(model: SiteModel, locale: Locale): readonly Option[] {
  const used = new Set(model.offerings.map((o) => o.platform));
  const categoryOf = (id: string): (typeof CATEGORY_ORDER)[number] =>
    model.platforms.get(id)?.category ?? "official";
  const configured = model.data.providers.platforms.map((p) => p.id).filter((id) => used.has(id));
  const extra = [...used].filter((id) => !configured.includes(id)).toSorted();
  return [...configured, ...extra]
    .map((id, order) => ({ id, order, category: categoryOf(id) }))
    .toSorted(
      (a, b) =>
        CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) ||
        a.order - b.order,
    )
    .map(({ id, category }) => ({
      id,
      name: platformName(model, id, locale),
      group: t(locale, `platform.category.${category}`),
    }));
}

export function toEventView(model: SiteModel, event: ChangeEvent, locale: Locale): EventView {
  const offering = model.offeringsById.get(event.offeringId);
  return {
    id: event.id,
    type: event.type,
    displayName: event.displayName,
    modelSlug: model.pageSlugs.get(event.offeringId) ?? event.modelSlug,
    vendor: event.vendor,
    vendorName: vendorName(model, event.vendor, locale),
    platformName: platformName(model, event.platform, locale),
    currency: event.currency,
    fields: event.fields,
    detectedAt: event.detectedAt,
    confirmedFromQuarantine: event.confirmedFromQuarantine,
    current:
      event.type === "new_model" && offering
        ? { input: offering.input, output: offering.output }
        : null,
    usdCny: model.usdCny,
    fxNote: fxNote(model, locale),
  };
}

/** 视频/图像事件 → EventView（首页今日变动用） */
export function toMediaEventView(
  model: SiteModel,
  event: ChangeEvent,
  locale: Locale,
  base: string,
): EventView {
  const unit = model.media.units.get(event.offeringId) ?? "per_second";
  const offering = model.media.offerings.find((o) => o.id === event.offeringId);
  return {
    ...toEventView(model, event, locale),
    current:
      event.type === "new_model" && offering
        ? { input: offering.input, output: offering.output }
        : null,
    unit,
    href: mediaEventHref(base, locale, event, unit),
  };
}

/** 计算器可用的报价：在售，且输入价和输出价都已知（或有阶梯价） */
export function calcOfferings(model: SiteModel, locale: Locale): readonly CalcOffering[] {
  const generalSlugs = new Set(
    model.models.filter((info) => isGeneral(info, info.offerings.filter(live))).map((i) => i.slug),
  );
  return model.offerings
    .filter((o) => eligible(o) && !model.outliers.has(o.id))
    .filter((o) => (o.input !== null && o.output !== null) || (o.tiers?.length ?? 0) > 0)
    .map((o) => ({
      id: o.id,
      target: goTarget(model, o)?.key ?? null,
      sponsored: goTarget(model, o)?.sponsored ?? false,
      modelSlug: pageSlugOf(model, o),
      displayName: o.displayName,
      vendor: o.vendor,
      vendorName: vendorName(model, o.vendor, locale),
      platform: o.platform,
      platformName: platformName(model, o.platform, locale),
      currency: o.currency,
      input: o.input,
      output: o.output,
      cacheRead: o.cacheRead,
      cacheWrite: o.cacheWrite,
      tiers: o.tiers,
      general: generalSlugs.has(o.modelSlug),
      free: o.isFree,
    }));
}

/** 混合价（USD）升序；未知排最后。用于平台对比表和走势图选线 */
export function byBlendedUsd(
  a: { readonly blended: { readonly usd: number | null } | null; readonly id: string },
  b: { readonly blended: { readonly usd: number | null } | null; readonly id: string },
): number {
  const pa = a.blended?.usd ?? Infinity;
  const pb = b.blended?.usd ?? Infinity;
  return pa - pb || a.id.localeCompare(b.id);
}

/** 走势图最多画几条线：平台多（转售价）时只画官方 + 最便宜的几家，避免挤成一团 */
export const MAX_CHART_SERIES = 6;

export function chartOfferings(
  model: SiteModel,
  info: ModelInfo,
  locale: Locale,
): readonly ChartOffering[] {
  const series = historyFor(model, info.slug);
  const withHistory = info.offerings.filter((o) => (series[o.id]?.length ?? 0) > 0);
  // 只有配置里明确标为官方的平台才算官方；未知平台按转售处理
  const isOfficial = (platform: string): boolean =>
    model.platforms.get(platform)?.category === "official";
  const official = withHistory.filter((o) => isOfficial(o.platform));
  const others = withHistory.filter((o) => !isOfficial(o.platform)).toSorted(byBlendedUsd);
  return [...official, ...others].slice(0, MAX_CHART_SERIES).map((o) => ({
    id: o.id,
    label: platformName(model, o.platform, locale),
    currency: o.currency,
    points: series[o.id] ?? [],
  }));
}

export interface MediaEventField {
  readonly field: ChangeField["field"];
  readonly old: number | null;
  readonly new: number | null;
  readonly pct: number | null;
  /** 输入参考图总是按张计价，其余按事件单位 */
  readonly unit: MediaUnit;
}

export interface MediaEventView {
  readonly id: string;
  readonly type: ChangeEvent["type"];
  readonly displayName: string;
  readonly vendorName: string;
  readonly detectedAt: string;
  readonly confirmedFromQuarantine: boolean;
  /** 原币种 */
  readonly currency: ChangeEvent["currency"];
  /** 汇率（USD→CNY），页面按顶部币种切换显示 */
  readonly usdCny: number;
  /** 「按 1 USD = 7.10 CNY 换算（2026-10-18）」 */
  readonly fxNote: string;
  readonly fields: readonly MediaEventField[];
}

/** 视频/图像变动（不含 context_change），最多 limit 条 */
export function mediaEventViews(
  model: SiteModel,
  events: readonly ChangeEvent[],
  locale: Locale,
  limit = 30,
): readonly MediaEventView[] {
  return events
    .filter((e) => e.type !== "context_change")
    .slice(0, limit)
    .map((e) => {
      const unit = model.media.units.get(e.offeringId) ?? "per_second";
      return {
        id: e.id,
        type: e.type,
        displayName: e.displayName,
        vendorName: vendorName(model, e.vendor, locale),
        detectedAt: e.detectedAt,
        confirmedFromQuarantine: e.confirmedFromQuarantine,
        currency: e.currency,
        usdCny: model.usdCny,
        fxNote: fxNote(model, locale),
        fields: e.fields.map((f) => ({
          field: f.field,
          old: f.old,
          new: f.new,
          pct: f.pct,
          // 输入参考图总是按张计价
          unit: f.field === "input" ? ("per_image" as const) : unit,
        })),
      };
    });
}
