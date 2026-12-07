/**
 * 价格徽章（DEV §3.35）：/badge/<vendor>/<model>.svg（美元、英文）和 /badge/cny/<vendor>/<model>.svg（人民币、中文），
 * 每天随数据更新，可以贴进 GitHub README、博客、文档：左边模型名，右边最低价（输入 / 输出，每百万 tokens）。
 * 样式参照常见的扁平徽章；文字宽度按字符估算（CJK 按全角），不依赖字体文件。
 */
import type { Currency } from "@aipb/shared";
import type { Locale } from "./locale";
import { cheapestPaid, live } from "./scenarios";
import { formatPrice } from "./shared-client";
import type { ModelInfo } from "./site-model";
import { escapeXml } from "./xml";

const HEIGHT = 20;
const PADDING = 6;
const FONT_SIZE = 11;
const LABEL_BG = "#555";
const VALUE_BG = "#2563eb";
const FREE_BG = "#16a34a";
const NA_BG = "#9ca3af";
const MAX_LABEL = 40;

export interface BadgeContent {
  readonly label: string;
  readonly value: string;
  readonly color: string;
}

/** 估算文字宽度（px）：全角字符按字号，窄字符按 0.35 倍，其余按 0.6 倍 */
export function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (/[⺀-鿿＀-￯]/.test(ch)) width += FONT_SIZE;
    else if (/[il.,:;|!'1\s]/.test(ch)) width += FONT_SIZE * 0.35;
    else width += FONT_SIZE * 0.6;
  }
  return Math.ceil(width);
}

function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

export function badgeSvg(content: BadgeContent): string {
  const label = escapeXml(truncate(content.label, MAX_LABEL));
  const value = escapeXml(content.value);
  const lw = textWidth(truncate(content.label, MAX_LABEL)) + PADDING * 2;
  const vw = textWidth(content.value) + PADDING * 2;
  const w = lw + vw;
  const title = `${label}: ${value}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${HEIGHT}" role="img" aria-label="${title}">`,
    `<title>${title}</title>`,
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>`,
    `<clipPath id="r"><rect width="${w}" height="${HEIGHT}" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)"><rect width="${lw}" height="${HEIGHT}" fill="${LABEL_BG}"/><rect x="${lw}" width="${vw}" height="${HEIGHT}" fill="${content.color}"/><rect width="${w}" height="${HEIGHT}" fill="url(#s)"/></g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,PingFang SC,Microsoft YaHei,sans-serif" font-size="${FONT_SIZE}">`,
    `<text x="${lw / 2}" y="14">${label}</text>`,
    `<text x="${lw + vw / 2}" y="14">${value}</text>`,
    `</g></svg>`,
  ].join("");
}

const UNIT: Readonly<Record<Locale, string>> = { zh: "/百万", en: "/1M" };

/** 模型徽章内容：最低在售付费价；只有免费报价时显示免费；都没有时显示「暂无」 */
export function modelBadge(info: ModelInfo, currency: Currency, locale: Locale): BadgeContent {
  const offerings = info.offerings.filter(live);
  const best = cheapestPaid(offerings);
  if (best) {
    const p = currency === "USD" ? best.converted.usd : best.converted.cny;
    const fmt = (v: number | null) => formatPrice(v, currency, { locale });
    return {
      label: info.displayName,
      value: `${fmt(p.input)} / ${fmt(p.output)} ${UNIT[locale]}`,
      color: VALUE_BG,
    };
  }
  if (offerings.some((o) => o.isFree))
    return { label: info.displayName, value: locale === "zh" ? "免费" : "free", color: FREE_BG };
  return { label: info.displayName, value: locale === "zh" ? "暂无报价" : "n/a", color: NA_BG };
}

/** 徽章相对路径（不含 base）：人民币版多一层 cny/ */
export function badgePath(slug: string, currency: Currency): string {
  return currency === "CNY" ? `badge/cny/${slug}.svg` : `badge/${slug}.svg`;
}

export function badgeResponse(info: ModelInfo, currency: Currency): Response {
  const locale: Locale = currency === "CNY" ? "zh" : "en";
  return new Response(badgeSvg(modelBadge(info, currency, locale)), {
    headers: { "Content-Type": "image/svg+xml; charset=utf-8" },
  });
}
