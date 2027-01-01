import { lowOutlierFields } from "./shared-client";
import { goTarget } from "./go";
/**
 * 把 SiteData 整理成页面需要的视图模型（构建时运行）。
 */
import type {
  ChangeEvent,
  HistoryFile,
  MediaUnit,
  Offering,
  OfferingStatus,
  PlatformConfig,
  Region,
  VendorConfig,
} from "@aipb/shared";
import { primaryChange, toPublicOffering, type PublicOffering } from "./derive";
import { daysBetween, shanghaiDate } from "./i18n";
import type { SiteData } from "./load-data";
import {
  toMediaRow,
  toPublicMediaOffering,
  type MediaRow,
  type PublicMediaOffering,
} from "./media";
import type { Locale } from "./locale";
import type { TableRow } from "./table";
import { versionPageSlugs, type PageSlugs } from "./version-pages";

export interface ModelInfo {
  readonly slug: string;
  readonly vendor: string;
  readonly model: string;
  readonly displayName: string;
  readonly contextWindow: number | null;
  readonly maxOutput: number | null;
  readonly modalities: readonly string[];
  readonly firstSeenAt: string;
  readonly status: OfferingStatus;
  /** 滚动别名（官方价已归到带版本的页面，这里只为保留旧网址）：带版本的页面 slug；普通模型为 null */
  readonly aliasOf: string | null;
  /** 含 removed，按平台排序（官方优先） */
  readonly offerings: readonly PublicOffering[];
  readonly rawOfferings: readonly Offering[];
}

export interface SiteModel {
  readonly data: SiteData;
  readonly hasData: boolean;
  readonly generatedAt: string;
  readonly dataDate: string;
  readonly usdCny: number;
  readonly fxDate: string;
  /** 全部（含 removed） */
  readonly allOfferings: readonly PublicOffering[];
  /** 公开（不含 removed） */
  readonly offerings: readonly PublicOffering[];
  readonly outliers: ReadonlySet<string>;
  readonly offeringsById: ReadonlyMap<string, PublicOffering>;
  readonly vendors: ReadonlyMap<string, VendorConfig>;
  readonly platforms: ReadonlyMap<string, PlatformConfig>;
  readonly models: readonly ModelInfo[];
  /** 按版本归到别的模型页的官方报价（version-pages.ts） */
  readonly pageSlugs: PageSlugs;
  /** 全部事件，detectedAt 倒序 */
  readonly events: readonly ChangeEvent[];
  readonly media: MediaModel;
}

/** 视频/图像报价（data/media/） */
export interface MediaModel {
  readonly hasData: boolean;
  readonly generatedAt: string | null;
  /** 公开（不含 removed） */
  readonly offerings: readonly PublicMediaOffering[];
  /** 全部事件，detectedAt 倒序 */
  readonly events: readonly ChangeEvent[];
  /** offeringId → 计价单位（含已下架，变动记录用） */
  readonly units: ReadonlyMap<string, MediaUnit>;
}

const STATUS_RANK: Readonly<Record<OfferingStatus, number>> = { active: 0, missing: 1, removed: 2 };

export function platformRank(platform: string): number {
  return platform === "official" ? 0 : 1;
}

function compareOfferings(
  a: { platform: string; id: string },
  b: { platform: string; id: string },
): number {
  return platformRank(a.platform) - platformRank(b.platform) || a.id.localeCompare(b.id);
}

export function sortEvents(events: readonly ChangeEvent[]): readonly ChangeEvent[] {
  return events.toSorted(
    (a, b) => b.detectedAt.localeCompare(a.detectedAt) || a.id.localeCompare(b.id),
  );
}

function modelStatus(offerings: readonly Offering[]): OfferingStatus {
  return (
    offerings.map((o) => o.status).toSorted((a, b) => STATUS_RANK[a] - STATUS_RANK[b])[0] ??
    "removed"
  );
}

function buildModel(
  slug: string,
  raw: readonly Offering[],
  publicById: ReadonlyMap<string, PublicOffering>,
  aliasOf: string | null,
): ModelInfo {
  const sorted = raw.toSorted(compareOfferings);
  const primary = sorted.find((o) => o.status !== "removed") ?? sorted[0];
  if (!primary) throw new Error("buildModel: 空的报价列表");
  return {
    slug,
    vendor: primary.vendor,
    model: slug.slice(primary.vendor.length + 1),
    displayName: primary.displayName,
    contextWindow:
      primary.contextWindow ?? sorted.find((o) => o.contextWindow !== null)?.contextWindow ?? null,
    maxOutput: primary.maxOutput ?? sorted.find((o) => o.maxOutput !== null)?.maxOutput ?? null,
    modalities: [...new Set(sorted.flatMap((o) => o.modalities))],
    firstSeenAt: sorted.map((o) => o.firstSeenAt).toSorted()[0] ?? primary.firstSeenAt,
    status: modelStatus(sorted),
    aliasOf,
    offerings: sorted
      .map((o) => publicById.get(o.id))
      .filter((o): o is PublicOffering => o !== undefined),
    rawOfferings: sorted,
  };
}

export function buildModels(
  offerings: readonly Offering[],
  publicById: ReadonlyMap<string, PublicOffering>,
  pageSlugs: PageSlugs = new Map(),
): readonly ModelInfo[] {
  const groups = Map.groupBy(offerings, (o) => pageSlugs.get(o.id) ?? o.modelSlug);
  // 官方价移走后没有别的报价的旧名字：保留页面，已收录的网址不变成 404
  const aliases = Map.groupBy(
    offerings.filter((o) => pageSlugs.has(o.id) && !groups.has(o.modelSlug)),
    (o) => o.modelSlug,
  );
  return [
    ...[...groups].map(([slug, group]) => buildModel(slug, group, publicById, null)),
    ...[...aliases].map(([slug, group]) =>
      buildModel(slug, group, publicById, pageSlugs.get(group[0]?.id ?? "") ?? null),
    ),
  ].toSorted((a, b) => a.slug.localeCompare(b.slug));
}

function buildMediaModel(data: SiteData, usdCny: number, dataDate: string): MediaModel {
  const { latest, histories, changeMonths } = data.media;
  const ctx = { usdCny, dataDate: latest?.dataDate ?? dataDate, histories };
  const offerings = (latest?.offerings ?? [])
    .filter((o) => o.status !== "removed")
    .map((o) => toPublicMediaOffering(o, ctx));
  return {
    hasData: offerings.length > 0,
    generatedAt: latest?.generatedAt ?? null,
    offerings,
    events: sortEvents(changeMonths.flatMap((m) => m.events)),
    units: new Map((latest?.offerings ?? []).map((o) => [o.id, o.unit] as const)),
  };
}

export function buildSiteModel(data: SiteData, now: string = new Date().toISOString()): SiteModel {
  const latest = data.latest;
  const generatedAt = latest?.generatedAt ?? now;
  const dataDate = latest?.dataDate ?? shanghaiDate(now);
  const usdCny = data.fx.latest.usdCny;
  const ctx = { usdCny, dataDate, histories: data.histories };
  const raw = latest?.offerings ?? [];
  const allOfferings = raw.map((o) => toPublicOffering(o, ctx));
  const byId = new Map(allOfferings.map((o) => [o.id, o]));
  const pageSlugs = versionPageSlugs(raw);
  const models = buildModels(raw, byId, pageSlugs);
  const outliers = new Set<string>();
  for (const m of models) {
    const peers = m.offerings.filter(
      (o) => o.status === "active" && !o.stale && !o.isFree && (o.blended?.usd ?? 0) > 0,
    );
    for (const o of peers)
      if (
        lowOutlierFields(
          o.converted.usd,
          peers.filter((p) => p.id !== o.id).map((p) => p.converted.usd),
        ).length
      )
        outliers.add(o.id);
  }
  return {
    data,
    hasData: allOfferings.some((o) => o.status !== "removed"),
    generatedAt,
    dataDate,
    usdCny,
    fxDate: data.fx.latest.date,
    allOfferings,
    offerings: allOfferings.filter((o) => o.status !== "removed"),
    offeringsById: byId,
    vendors: new Map(data.providers.vendors.map((v) => [v.id, v])),
    platforms: new Map(data.providers.platforms.map((p) => [p.id, p])),
    models,
    outliers,
    pageSlugs,
    events: sortEvents(data.changeMonths.flatMap((m) => m.events)),
    media: buildMediaModel(data, usdCny, dataDate),
  };
}

export function vendorName(model: SiteModel, id: string, locale: Locale): string {
  const vendor = model.vendors.get(id);
  if (!vendor) return id;
  return locale === "zh" ? vendor.nameZh : vendor.nameEn;
}

export function vendorRegion(model: SiteModel, id: string): Region {
  return model.vendors.get(id)?.region ?? "intl";
}

export function platformName(model: SiteModel, id: string, locale: Locale): string {
  const platform = model.platforms.get(id);
  if (!platform) return id;
  return locale === "zh" ? platform.nameZh : platform.nameEn;
}

export function findModel(model: SiteModel, slug: string): ModelInfo | undefined {
  return model.models.find((m) => m.slug === slug);
}

/** 报价所在的模型页（官方报价可能按版本归到别的页面） */
export function pageSlugOf(
  model: SiteModel,
  offering: { readonly id: string; readonly modelSlug: string },
): string {
  return model.pageSlugs.get(offering.id) ?? offering.modelSlug;
}

/** 原来属于这个 slug 的官方价移到了哪一页；没有移动时为 null */
export function movedOfficial(
  model: SiteModel,
  slug: string,
): { readonly slug: string; readonly name: string } | null {
  for (const [id, target] of model.pageSlugs) {
    const offering = model.offeringsById.get(id);
    if (offering?.modelSlug === slug && offering.status !== "removed")
      return { slug: target, name: offering.displayName };
  }
  return null;
}

/** 模型页的历史序列：历史文件按 modelSlug 存，移走的官方报价跟着报价走 */
export function historyFor(model: SiteModel, slug: string): HistoryFile["series"] {
  const own = model.data.histories.get(slug)?.series ?? {};
  const info = findModel(model, slug);
  if (!info) return own;
  const kept = Object.entries(own).filter(
    ([id]) => info.aliasOf !== null || (model.pageSlugs.get(id) ?? slug) === slug,
  );
  const moved = info.offerings.flatMap((o) => {
    const series = model.data.histories.get(o.modelSlug)?.series[o.id];
    return o.modelSlug !== slug && series ? [[o.id, series] as const] : [];
  });
  return Object.fromEntries([...kept, ...moved]);
}

/** 模型页的变动记录，规则同 historyFor */
export function eventsFor(model: SiteModel, slug: string): readonly ChangeEvent[] {
  const isAlias = (findModel(model, slug)?.aliasOf ?? null) !== null;
  return model.events.filter((e) => {
    const page = model.pageSlugs.get(e.offeringId) ?? e.modelSlug;
    return page === slug || (isAlias && e.modelSlug === slug);
  });
}

/** 首页「今日变动」：文本和视频/图像事件合并，按时间倒序；isMedia 按对象判断来自哪条线 */
export function homeEvents(model: SiteModel): {
  readonly events: readonly ChangeEvent[];
  readonly isMedia: (event: ChangeEvent) => boolean;
} {
  const media = new Set(model.media.events);
  return {
    events: sortEvents([...model.events, ...model.media.events]),
    isMedia: (event) => media.has(event),
  };
}

/** 最近 N 小时内的事件（不含只记录不推送的 context_change） */
export function recentEvents(
  events: readonly ChangeEvent[],
  nowIso: string,
  hours = 24,
  limit = 6,
): { readonly items: readonly ChangeEvent[]; readonly total: number } {
  const since = Date.parse(nowIso) - hours * 3_600_000;
  const matched = events.filter(
    (e) => e.type !== "context_change" && Date.parse(e.detectedAt) >= since,
  );
  return { items: matched.slice(0, limit), total: matched.length };
}

export function eventsWithinDays(
  events: readonly ChangeEvent[],
  nowIso: string,
  days: number,
): readonly ChangeEvent[] {
  const since = Date.parse(nowIso) - days * 86_400_000;
  return events.filter((e) => Date.parse(e.detectedAt) >= since);
}

export interface EventGroup {
  readonly date: string;
  readonly events: readonly ChangeEvent[];
}

/** 按北京时间日期分组，保持输入顺序 */
export function groupEventsByDate(events: readonly ChangeEvent[]): readonly EventGroup[] {
  const groups = Map.groupBy(events, (e) => shanghaiDate(e.detectedAt));
  return [...groups.entries()].map(([date, items]) => ({ date, events: items }));
}

export function staleDays(offering: { readonly fetchedAt: string }, nowIso: string): number {
  return Math.max(0, daysBetween(offering.fetchedAt, nowIso));
}

export function toTableRow(model: SiteModel, offering: PublicOffering, locale: Locale): TableRow {
  return {
    id: offering.id,
    modelSlug: pageSlugOf(model, offering),
    model: offering.model,
    displayName: offering.displayName,
    vendor: offering.vendor,
    vendorName: vendorName(model, offering.vendor, locale),
    region: vendorRegion(model, offering.vendor),
    platform: offering.platform,
    platformName: platformName(model, offering.platform, locale),
    currency: offering.currency,
    input: offering.input,
    output: offering.output,
    cacheRead: offering.cacheRead,
    usd: [
      offering.converted.usd.input,
      offering.converted.usd.output,
      offering.converted.usd.cacheRead,
    ],
    cny: [
      offering.converted.cny.input,
      offering.converted.cny.output,
      offering.converted.cny.cacheRead,
    ],
    blendedUsd: offering.blended?.usd ?? null,
    contextWindow: offering.contextWindow,
    change7d: primaryChange(offering.change7d),
    isFree: offering.isFree,
    stale: offering.stale,
    outlier: model.outliers.has(offering.id),
    target: goTarget(model, offering)?.key ?? null,
    sponsored: goTarget(model, offering)?.sponsored ?? false,
    status: offering.status,
    fetchedAt: offering.fetchedAt,
    hasTiers: (offering.tiers?.length ?? 0) > 1,
  };
}

export function toMediaTableRow(
  model: SiteModel,
  offering: PublicMediaOffering,
  locale: Locale,
): MediaRow {
  return toMediaRow(offering, {
    vendorName: vendorName(model, offering.vendor, locale),
    platformName: platformName(model, offering.platform, locale),
  });
}
