/**
 * sitemap.xml：每个页面列出中英文两个版本，并用 xhtml:link 标注 hreflang；
 * 只有中文版的页面（zhOnlyPaths）只列中文网址，不声明英文版。
 * lastmod 可以按页面给（模型页 = 该模型最近一次价格变动的日期），也可以给统一日期。
 */
import { HTML_LANG, LOCALES, type Locale } from "./locale";
import { absoluteUrl, joinBase, localePath } from "./url";
import { el, textEl, xmlDocument, type XmlElement } from "./xml";

export type SitemapLastmod = string | ((path: string) => string);

export function buildSitemap(
  site: string,
  base: string,
  paths: readonly string[],
  lastmod: SitemapLastmod,
  zhOnlyPaths: readonly string[] = [],
): string {
  const href = (locale: Locale, path: string): string =>
    absoluteUrl(site, joinBase(base, localePath(locale, path)));
  const lastmodOf = (path: string): string => {
    const value = typeof lastmod === "function" ? lastmod(path) : lastmod;
    return value.slice(0, 10);
  };
  const entries = (path: string, locales: readonly Locale[]): readonly XmlElement[] =>
    locales.map((locale) =>
      el("url", {}, [
        textEl("loc", href(locale, path)),
        textEl("lastmod", lastmodOf(path)),
        ...locales.map((alt) =>
          el("xhtml:link", { rel: "alternate", hreflang: HTML_LANG[alt], href: href(alt, path) }),
        ),
        el("xhtml:link", { rel: "alternate", hreflang: "x-default", href: href("zh", path) }),
      ]),
    );
  const urls = [
    ...paths.flatMap((path) => entries(path, LOCALES)),
    ...zhOnlyPaths.flatMap((path) => entries(path, ["zh"])),
  ];
  return xmlDocument(
    el(
      "urlset",
      {
        xmlns: "http://www.sitemaps.org/schemas/sitemap/0.9",
        "xmlns:xhtml": "http://www.w3.org/1999/xhtml",
      },
      urls,
    ),
  );
}
