/**
 * 国内外价差（DEV §3.17）：同一模型的国内官方价 vs OpenRouter 价，按混合价（USD）比较。
 * 国内官方价优先取「官方（国内站）」，没有时取国内厂商以人民币计价的官方价。
 * 只比较同一版本（same-version.ts）：没有同版本的 OpenRouter 价时不算价差。
 * OpenRouter 的模型价是它当前最便宜那家服务商的报价；输入价或输出价比同模型其它平台的中位数
 * 低 3 倍以上时（多为小服务商的特殊定价），视为不具代表性，不算价差（DEV §3.5 V9）。
 */
import type { PublicOffering } from "./derive";
import { sameVersionOffering } from "./same-version";
import { lowOutlierFields } from "./shared-client";
import { pageSlugOf, type SiteModel } from "./site-model";

export interface PriceGap {
  /** 国内官方价所在的模型页（可能按版本归到别的页面，version-pages.ts） */
  readonly modelSlug: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly domestic: PublicOffering;
  readonly openrouter: PublicOffering;
  /** (国内 − OpenRouter) / OpenRouter；负数 = 国内更便宜 */
  readonly pct: number;
}

export function domesticOffering(model: SiteModel, slug: string): PublicOffering | null {
  const cn = model.offeringsById.get(`official-cn:${slug}`);
  if (cn) return cn;
  const official = model.offeringsById.get(`official:${slug}`);
  return official?.currency === "CNY" ? official : null;
}

export type OfferingsBySlug = ReadonlyMap<string, readonly PublicOffering[]>;

export function offeringsBySlug(model: SiteModel): OfferingsBySlug {
  return Map.groupBy(model.offerings, (o) => o.modelSlug);
}

/** 与国内官方价同版本、且相对该版本其它平台不是异常低的 OpenRouter 价 */
export function comparableOpenRouter(
  model: SiteModel,
  domestic: PublicOffering,
  bySlug: OfferingsBySlug,
): PublicOffering | null {
  const openrouter = sameVersionOffering(model, domestic, "openrouter");
  if (!openrouter) return null;
  const peers = (bySlug.get(openrouter.modelSlug) ?? [])
    .filter((o) => o.platform !== "openrouter")
    .map((o) => o.converted.usd);
  return lowOutlierFields(openrouter.converted.usd, peers).length > 0 ? null : openrouter;
}

function gapWith(model: SiteModel, slug: string, bySlug: OfferingsBySlug): PriceGap | null {
  const domestic = domesticOffering(model, slug);
  const openrouter = domestic && comparableOpenRouter(model, domestic, bySlug);
  const a = domestic?.blended?.usd ?? null;
  const b = openrouter?.blended?.usd ?? null;
  if (!domestic || !openrouter || a === null || b === null || a <= 0 || b <= 0) return null;
  return {
    modelSlug: pageSlugOf(model, domestic),
    displayName: domestic.displayName,
    vendor: domestic.vendor,
    domestic,
    openrouter,
    pct: (a - b) / b,
  };
}

export function gapFor(model: SiteModel, slug: string): PriceGap | null {
  const bySlug = offeringsBySlug(model);
  // 按版本归到这一页的官方价，原来的 modelSlug 也要查
  const moved = [...model.pageSlugs].flatMap(([id, page]) => {
    const offering = page === slug ? model.offeringsById.get(id) : undefined;
    return offering ? [offering.modelSlug] : [];
  });
  for (const candidate of [slug, ...moved]) {
    const gap = gapWith(model, candidate, bySlug);
    if (gap?.modelSlug === slug) return gap;
  }
  return null;
}

/** 全部有价差的模型，按价差绝对值降序 */
export function allGaps(model: SiteModel): readonly PriceGap[] {
  const bySlug = offeringsBySlug(model);
  return [...bySlug.keys()]
    .flatMap((slug) => {
      const gap = gapWith(model, slug, bySlug);
      return gap ? [gap] : [];
    })
    .toSorted(
      (x, y) => Math.abs(y.pct) - Math.abs(x.pct) || x.modelSlug.localeCompare(y.modelSlug),
    );
}
