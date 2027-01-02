/** RSS / sitemap / robots 的静态端点实现（页面文件只负责转发） */
import type { Locale } from "./locale";
import { boardData, boardTableRows } from "./board-data";
import { changeEventViews } from "./changes-data";
import { modelCardNode, ogModelCard, pngResponse, renderPng, siteCardNode } from "./og";
import type { TableRow } from "./table";
import { buildRss } from "./rss";
import { getSiteModel } from "./site-data";
import { t } from "./i18n";
import { mediaEventHref } from "./media";
import {
  eventsFor,
  homeEvents,
  platformName,
  vendorName,
  type ModelInfo,
  type SiteModel,
} from "./site-model";
import { PLAN_TOPICS } from "./plan-topics";
import { SCENARIOS } from "./scenarios";
import { siteVersus } from "./versus";
import { providers, guides } from "./guides";
import { buildSitemap } from "./sitemap";
import { absoluteUrl, joinBase, modelPath, normalizeBase, pageHref } from "./url";
import { calcOfferings } from "./views";

const DEFAULT_SITE = "http://localhost:4321";

function siteOrigin(site: URL | undefined): string {
  return (site ?? new URL(DEFAULT_SITE)).origin;
}

function currentBase(): string {
  return normalizeBase(import.meta.env?.BASE_URL ?? process.env["BASE_PATH"]);
}

/** 总订阅源：文本和视频/图像事件合并 */
export function rssXml(model: SiteModel, locale: Locale, site: string, base: string): string {
  const home = homeEvents(model);
  const mediaById = new Map(model.media.offerings.map((o) => [o.id, o] as const));
  return buildRss(home.events, {
    locale,
    site,
    base,
    generatedAt: model.generatedAt,
    platformName: (id) => platformName(model, id, locale),
    pageSlug: (event) => model.pageSlugs.get(event.offeringId),
    currentPrices: (id) => model.offeringsById.get(id) ?? mediaById.get(id) ?? null,
    media: (event) => {
      if (!home.isMedia(event)) return null;
      const unit = model.media.units.get(event.offeringId) ?? "per_second";
      return { unit, path: mediaEventHref(base, locale, event, unit) };
    },
  });
}

/** 模型订阅源相对路径（不含 base、不含语言前缀）：models/vendor/model/rss.xml */
export function modelRssPath(slug: string): string {
  return `${modelPath(slug)}rss.xml`;
}

/** 单个模型的价格变动订阅源 */
export function modelRssXml(
  model: SiteModel,
  info: ModelInfo,
  locale: Locale,
  site: string,
  base: string,
): string {
  return buildRss(eventsFor(model, info.slug), {
    locale,
    site,
    base,
    generatedAt: model.generatedAt,
    platformName: (id) => platformName(model, id, locale),
    pageSlug: (event) => model.pageSlugs.get(event.offeringId),
    currentPrices: (id) => model.offeringsById.get(id) ?? null,
    channelTitle: t(locale, "rss.modelTitle", { name: info.displayName }),
    channelLink: absoluteUrl(site, pageHref(base, locale, modelPath(info.slug))),
  });
}

export function modelRssResponse(info: ModelInfo, locale: Locale, site: URL | undefined): Response {
  const xml = modelRssXml(getSiteModel(), info, locale, siteOrigin(site), currentBase());
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}

export function rssResponse(locale: Locale, site: URL | undefined): Response {
  const xml = rssXml(getSiteModel(), locale, siteOrigin(site), currentBase());
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}

/** media/ 已并入首页价格榜标签，只保留跳转页，不进 sitemap */
export const STATIC_PAGES = [
  "",
  "calculator/",
  "platforms/",
  "changes/",
  "cn-vs-intl/",
  "best/",
  "plans/",
  ...SCENARIOS.map((s) => s.path),
  "vs/",
  "alerts/",
  "about/",
] as const;

/** 只有中文版的页面，sitemap 里只列中文网址 */
export const ZH_ONLY_PAGES: readonly string[] = [
  ...PLAN_TOPICS.map((topic) => topic.path),
  ...guides.map((g) => "guides/" + g.slug + "/"),
];

export function sitemapPaths(model: SiteModel): readonly string[] {
  return [
    ...STATIC_PAGES,
    ...providers(model).map((p) => "platforms/" + p.key + "/"),
    ...model.models.map((m) => modelPath(m.slug)),
    ...siteVersus(model).pairs.map((p) => p.path),
  ];
}

/**
 * 每个网址的 lastmod：模型页 = 该模型最近一次价格变动的日期（没变过就是首次收录日），
 * 对比页 = 两个模型中较新的那个；其余数据页 = 全站最近一次变动的日期。
 * 不再每天把所有网址都标成构建当天（那样搜索引擎会忽略 lastmod）。
 */
export function sitemapLastmod(model: SiteModel): (path: string) => string {
  const day = (iso: string | undefined): string | undefined => iso?.slice(0, 10);
  const latestEvent = day(model.events[0]?.detectedAt) ?? day(model.generatedAt) ?? "";
  const modelDay = new Map<string, string>();
  for (const info of model.models) {
    const last = eventsFor(model, info.slug)[0]?.detectedAt ?? info.firstSeenAt;
    modelDay.set(info.slug, day(last) ?? latestEvent);
  }
  const pairDay = new Map<string, string>();
  for (const pair of siteVersus(model).pairs) {
    const a = modelDay.get(pair.a.info.slug) ?? latestEvent;
    const b = modelDay.get(pair.b.info.slug) ?? latestEvent;
    pairDay.set(pair.path, a > b ? a : b);
  }
  return (path: string): string => {
    if (path.startsWith("models/")) {
      return modelDay.get(path.slice("models/".length).replace(/\/$/, "")) ?? latestEvent;
    }
    if (path.startsWith("vs/")) return pairDay.get(path) ?? latestEvent;
    return latestEvent;
  };
}

export function sitemapResponse(site: URL | undefined): Response {
  const model = getSiteModel();
  const xml = buildSitemap(
    siteOrigin(site),
    currentBase(),
    sitemapPaths(model),
    sitemapLastmod(model),
    ZH_ONLY_PAGES,
  );
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}

export function robotsResponse(site: URL | undefined): Response {
  const sitemap = absoluteUrl(siteOrigin(site), joinBase(currentBase(), "sitemap.xml"));
  // 站外跳转页（lib/go.ts）只用来统计点击，不需要收录
  const go = joinBase(currentBase(), "go/");
  // 开放接口（/api/v1/*.json）是给程序读的数据，别占搜索引擎抓网页的额度；不影响程序调用
  const api = joinBase(currentBase(), "api/");
  return new Response(
    `User-agent: *\nAllow: /\nDisallow: ${go}\nDisallow: ${api}\n\nSitemap: ${sitemap}\n`,
    {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    },
  );
}

/** 首页价格榜全量数据（不缩进，减小体积） */
export function boardDataResponse(locale: Locale): Response {
  return new Response(JSON.stringify(boardData(getSiteModel(), locale, import.meta.env.BASE_URL)), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** 计算器报价数据（不内嵌进 HTML，改由浏览器按需取）：这些报价字段多、体积上 MB */
export function calculatorDataResponse(locale: Locale): Response {
  return new Response(JSON.stringify({ offerings: calcOfferings(getSiteModel(), locale) }), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** 变动页全量事件视图（不缩进，减小体积）：首屏 HTML 只内嵌前 100 条，其余由 ChangeLog 按需取 */
export function changesDataResponse(locale: Locale): Response {
  return new Response(JSON.stringify({ events: changeEventViews(getSiteModel(), locale) }), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** 卡片页脚显示的站点地址：去掉协议和末尾斜杠 */
function displayHost(site: URL | undefined): string {
  return absoluteUrl(siteOrigin(site), joinBase(currentBase(), ""))
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
}

const tableRowsCache = new Map<Locale, readonly TableRow[]>();
function tableRows(locale: Locale): readonly TableRow[] {
  const cached = tableRowsCache.get(locale);
  if (cached) return cached;
  const rows = boardTableRows(getSiteModel(), locale);
  tableRowsCache.set(locale, rows);
  return rows;
}

export async function modelOgResponse(
  info: ModelInfo,
  locale: Locale,
  site: URL | undefined,
): Promise<Response> {
  const card = ogModelCard(tableRows(locale), info.slug, locale) ?? {
    displayName: info.displayName,
    vendorName: vendorName(getSiteModel(), info.vendor, locale),
    price: "—",
    detail: "",
  };
  return pngResponse(await renderPng(modelCardNode(card, locale, displayHost(site))));
}

export async function siteOgResponse(locale: Locale, site: URL | undefined): Promise<Response> {
  const rows = tableRows(locale);
  const stats = t(locale, "og.siteStats", {
    models: new Set(rows.map((r) => r.modelSlug)).size,
    count: rows.length,
    platforms: new Set(rows.map((r) => r.platform)).size,
  });
  return pngResponse(await renderPng(siteCardNode(locale, displayHost(site), stats)));
}
