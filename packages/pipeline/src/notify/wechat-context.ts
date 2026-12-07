/**
 * 公众号文章的上下文：厂商 / 平台中文名取自 providers.yaml，文本模型价格取自 latest.json，
 * 视频/图像价格取自 media/latest.json，汇率取自 fx.json。
 */
import path from "node:path";
import {
  FxFileSchema,
  LatestFileSchema,
  MediaLatestFileSchema,
  type MediaOffering,
  type Offering,
  type ProvidersConfig,
} from "@aipb/shared";
import { loadProviders } from "../config-files";
import { MEDIA_DIR } from "../steps/media-lane";
import { readJsonFile } from "../steps/state";
import type { ArticleContext, MediaPrice, PricePair } from "./wechat-article";

/** 同一模型的官方价：国内站优先（读者多在国内），其次国际站；只取在售的 */
const OFFICIAL_ORDER = ["official-cn", "official"] as const;

function officialIndex(offerings: readonly Offering[]): ReadonlyMap<string, PricePair> {
  const index = new Map<string, PricePair>();
  for (const platform of [...OFFICIAL_ORDER].reverse()) {
    for (const o of offerings) {
      if (o.platform !== platform || o.status !== "active" || o.stale) continue;
      index.set(o.modelSlug, { input: o.input, output: o.output, currency: o.currency });
    }
  }
  return index;
}

export function toMediaPrice(m: MediaOffering): MediaPrice {
  const tiers = (m.tiers ?? []).map((t) => t.output).filter((v): v is number => v !== null);
  return {
    output: m.output,
    currency: m.currency,
    unit: m.unit,
    kind: m.kind,
    range: tiers.length > 1 ? [Math.min(...tiers), Math.max(...tiers)] : null,
  };
}

export function createArticleContext(
  providers: ProvidersConfig,
  offerings: readonly Offering[],
  usdCny: number | null,
  mediaOfferings: readonly MediaOffering[] = [],
): ArticleContext {
  const vendors = new Map(providers.vendors.map((v) => [v.id, v.nameZh]));
  const platforms = new Map(providers.platforms.map((p) => [p.id, p.nameZh]));
  const byId = new Map(offerings.map((o) => [o.id, o]));
  const mediaById = new Map(mediaOfferings.map((m) => [m.id, m]));
  const official = officialIndex(offerings);
  return {
    usdCny,
    vendorName: (id) => vendors.get(id) ?? id,
    platformName: (id) => platforms.get(id) ?? id,
    priceOf: (offeringId) => {
      const o = byId.get(offeringId);
      return o ? { input: o.input, output: o.output, currency: o.currency } : null;
    },
    mediaPriceOf: (offeringId) => {
      const m = mediaById.get(offeringId);
      return m ? toMediaPrice(m) : null;
    },
    officialPriceOf: (modelSlug) => official.get(modelSlug) ?? null,
    offerings,
    mediaOfferings,
  };
}

export async function loadArticleContext(
  rootDir: string,
  dataDir: string,
): Promise<ArticleContext> {
  return (await loadArticleData(rootDir, dataDir)).ctx;
}

/** 上下文 + 当天全部报价（周报的最便宜排行要用） */
export async function loadArticleData(
  rootDir: string,
  dataDir: string,
): Promise<{ readonly ctx: ArticleContext; readonly offerings: readonly Offering[] }> {
  const [providers, latest, media, fx] = await Promise.all([
    loadProviders(rootDir),
    readJsonFile(path.join(dataDir, "latest.json"), LatestFileSchema),
    readJsonFile(path.join(dataDir, MEDIA_DIR, "latest.json"), MediaLatestFileSchema),
    readJsonFile(path.join(dataDir, "fx.json"), FxFileSchema),
  ]);
  const offerings = latest?.offerings ?? [];
  return {
    ctx: createArticleContext(
      providers,
      offerings,
      fx?.latest.usdCny ?? null,
      media?.offerings ?? [],
    ),
    offerings,
  };
}
