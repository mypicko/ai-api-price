/**
 * JSON-LD 结构化数据（SEO）：让搜索引擎直接读懂站点、模型页的价格区间、
 * 榜单列表、计算器工具页和套餐页的常见问题。纯数据构造，构建时运行，不增加前端 JS。
 */
import { t } from "./i18n";
import { HTML_LANG, type Locale } from "./locale";

export type JsonLd = Readonly<Record<string, unknown>>;

export interface Crumb {
  readonly name: string;
  readonly url: string;
}

/** 首页：WebSite + 站内搜索（首页支持 ?q= 关键字） */
export function websiteJsonLd(locale: Locale, homeUrl: string, description: string): JsonLd {
  return {
    "@type": "WebSite",
    "@id": `${homeUrl}#website`,
    name: t(locale, "site.name"),
    url: homeUrl,
    description,
    inLanguage: HTML_LANG[locale],
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${homeUrl}?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}

/** 面包屑导航 */
export function breadcrumbJsonLd(items: readonly Crumb[]): JsonLd {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export interface ModelOfferSummary {
  /** 混合价（每百万 tokens，3:1）最低 / 最高，USD；没有可比较的报价时为 null */
  readonly low: number | null;
  readonly high: number | null;
  /** 在售平台（报价）数 */
  readonly offerCount: number;
}

/** 模型详情页：Product + AggregateOffer（价格区间） */
export function modelProductJsonLd(args: {
  readonly name: string;
  readonly description: string;
  readonly vendorName: string;
  readonly url: string;
  readonly summary: ModelOfferSummary;
}): JsonLd | null {
  const { name, description, vendorName, url, summary } = args;
  if (summary.low === null || summary.high === null || summary.offerCount === 0) return null;
  // 价格为混合价（USD / 每百万 tokens），保留 4 位有效数字即可
  const round = (value: number): number => Number(value.toPrecision(4));
  return {
    "@type": "Product",
    name,
    description,
    category: "AI API",
    brand: { "@type": "Brand", name: vendorName },
    url,
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "USD",
      lowPrice: round(summary.low),
      highPrice: round(summary.high),
      offerCount: summary.offerCount,
      url,
    },
  };
}

/** 有序列表（榜单、对比入口、平台列表等） */
export function itemListJsonLd(name: string, items: readonly Crumb[]): JsonLd | null {
  if (items.length === 0) return null;
  return {
    "@type": "ItemList",
    name,
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      url: item.url,
    })),
  };
}

/** 在线工具页（成本计算器） */
export function webApplicationJsonLd(args: {
  readonly name: string;
  readonly description: string;
  readonly url: string;
  readonly locale: Locale;
}): JsonLd {
  const { name, description, url, locale } = args;
  return {
    "@type": "WebApplication",
    name,
    description,
    url,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript",
    inLanguage: HTML_LANG[locale],
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
  };
}

export interface QaItem {
  readonly q: string;
  readonly a: string;
}

/** 常见问题（编程套餐页） */
export function faqJsonLd(items: readonly QaItem[]): JsonLd | null {
  if (items.length === 0) return null;
  return {
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}

/** 指南文章页 */
export function articleJsonLd(args: {
  readonly headline: string;
  readonly description: string;
  readonly url: string;
  readonly locale: Locale;
  readonly dateModified: string;
  readonly siteName: string;
}): JsonLd {
  const { headline, description, url, locale, dateModified, siteName } = args;
  return {
    "@type": "Article",
    headline,
    description,
    url,
    mainEntityOfPage: url,
    dateModified,
    inLanguage: HTML_LANG[locale],
    author: { "@type": "Organization", name: siteName, url: new URL(url).origin },
  };
}
