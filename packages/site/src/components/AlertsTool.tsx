/**
 * 提醒页 /alerts/ 的交互部分（DEV §3.37）：管理要关注的模型（就是收藏列表），
 * 生成每个模型的 RSS 地址，一键复制或下载 OPML（RSS 阅读器通用的订阅列表）。
 */
import { useStore } from "@nanostores/react";
import { useEffect, useMemo, useState } from "react";
import { buildOpml, type AlertPrices } from "../lib/alerts";
import { createT } from "../lib/i18n";
import type { Locale } from "../lib/locale";
import { localePath } from "../lib/url";
import { $favorites, toggleFavorite } from "../stores/collections";
import { loadAlertPrices } from "../lib/alert-client";
import { useCollections } from "./CollectionButtons";

export interface AlertsToolProps {
  readonly locale: Locale;
  readonly pricesUrl: string;
  /** 订阅地址前缀（主站绝对地址，含 base，以 / 结尾） */
  readonly feedBase: string;
}

const SUGGEST_LIMIT = 8;

export function feedUrl(feedBase: string, locale: Locale, slug: string): string {
  return `${feedBase.replace(/\/+$/, "")}${localePath(locale, `models/${slug}/rss.xml`)}`;
}

export function AlertsTool({ locale, pricesUrl, feedBase }: AlertsToolProps) {
  useCollections();
  const t = createT(locale);
  const favorites = useStore($favorites);
  const [prices, setPrices] = useState<AlertPrices>({});
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");

  useEffect(() => {
    loadAlertPrices(pricesUrl)
      .then(setPrices)
      .catch((error: unknown) => {
        console.warn("价格提醒数据加载失败", error);
        setFailed(true);
      });
  }, [pricesUrl]);

  const name = (slug: string): string => prices[slug]?.[0] ?? slug;
  const feeds = favorites.map((slug) => ({
    title: t("rss.modelTitle", { name: name(slug) }),
    url: feedUrl(feedBase, locale, slug),
  }));

  const suggestions = useMemo(() => {
    const q = query
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, "");
    if (q.length < 2) return [];
    return Object.entries(prices)
      .filter(
        ([slug, [n]]) =>
          !favorites.includes(slug) &&
          `${slug}${n}`
            .toLowerCase()
            .replace(/[\s_-]+/g, "")
            .includes(q),
      )
      .slice(0, SUGGEST_LIMIT);
  }, [query, prices, favorites]);

  const downloadOpml = () => {
    const blob = new Blob([buildOpml(t("alerts.opmlTitle"), feeds)], {
      type: "text/x-opml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ai-api-price-alerts.opml";
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyAll = () => {
    navigator.clipboard
      .writeText(feeds.map((f) => f.url).join("\n"))
      .then(() => setCopied("ok"))
      .catch(() => setCopied("fail"));
  };

  return (
    <div className="flex flex-col gap-4" data-testid="alerts-tool">
      <label className="flex flex-col gap-1 text-small">
        <span className="font-medium">{t("alerts.add")}</span>
        <input
          type="search"
          className="rounded-md border border-border bg-bg px-3 py-2"
          placeholder={t("alerts.addPlaceholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="alerts-search"
        />
      </label>
      {suggestions.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {suggestions.map(([slug, [n]]) => (
            <li key={slug}>
              <button
                type="button"
                className="rounded-md border border-border px-3 py-1.5 text-small hover:border-accent hover:text-accent"
                onClick={() => {
                  toggleFavorite(slug);
                  setQuery("");
                }}
                data-testid="alerts-suggestion"
              >
                + {n} <span className="text-micro text-text-muted">{slug}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="text-small text-up">{t("alerts.loadError")}</p>}

      {favorites.length === 0 ? (
        <p
          className="rounded-lg border border-dashed border-border p-4 text-text-muted"
          data-testid="alerts-empty"
        >
          {t("alerts.empty")}
        </p>
      ) : (
        <>
          <ul
            className="divide-y divide-border rounded-lg border border-border"
            data-testid="alerts-list"
          >
            {favorites.map((slug) => (
              <li
                key={slug}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-small"
              >
                <span className="font-medium">{name(slug)}</span>
                <code className="min-w-0 flex-1 truncate font-mono text-micro text-text-muted">
                  {feedUrl(feedBase, locale, slug)}
                </code>
                <button
                  type="button"
                  className="link"
                  onClick={() => toggleFavorite(slug)}
                  aria-label={t("fav.remove", { name: name(slug) })}
                >
                  {t("alerts.remove")}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-md bg-accent px-4 py-2 text-small font-medium text-white"
              onClick={downloadOpml}
              data-testid="alerts-opml"
            >
              {t("alerts.opml", { count: feeds.length })}
            </button>
            <button
              type="button"
              className="rounded-md border border-border px-4 py-2 text-small"
              onClick={copyAll}
            >
              {t("alerts.copy")}
            </button>
            {copied && (
              <span className="text-small text-text-muted">
                {t(copied === "ok" ? "compare.copied" : "compare.copyFailed")}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
