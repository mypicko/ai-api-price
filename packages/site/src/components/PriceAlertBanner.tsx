/**
 * 价格变动提醒横幅（DEV §3.37）：有收藏时才取 data/prices.json，和上次的快照对比，
 * 收藏的模型价格变了就在页面顶部提示；点「知道了」更新快照。没有收藏时什么都不做（不发请求）。
 */
import { useStore } from "@nanostores/react";
import { useEffect, useState } from "react";
import {
  ALERT_SNAPSHOT_KEY,
  diffPrices,
  needsBackfill,
  nextSnapshot,
  parseAlertPrices,
  parseSnapshot,
  type AlertPrices,
  type PriceChange,
} from "../lib/alerts";
import { whenIdle } from "../lib/board-client";
import { createT } from "../lib/i18n";
import type { Locale } from "../lib/locale";
import { formatPct } from "../lib/shared-client";
import { $favorites } from "../stores/collections";
import { useCollections } from "./CollectionButtons";

export interface PriceAlertBannerProps {
  readonly locale: Locale;
  /** data/prices.json（含 base） */
  readonly pricesUrl: string;
  /** 提醒页（含 base 和语言前缀） */
  readonly alertsHref: string;
}

const SHOWN = 3;

let pricesPromise: Promise<AlertPrices> | null = null;

/** 同一页面只取一次 */
export function loadAlertPrices(url: string, fetcher: typeof fetch = fetch): Promise<AlertPrices> {
  pricesPromise ??= fetcher(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<unknown>;
    })
    .then(parseAlertPrices)
    .catch((error: unknown) => {
      pricesPromise = null;
      throw error;
    });
  return pricesPromise;
}

function readSnapshot() {
  try {
    return parseSnapshot(window.localStorage.getItem(ALERT_SNAPSHOT_KEY));
  } catch {
    return null;
  }
}

function writeSnapshot(value: unknown): void {
  try {
    window.localStorage.setItem(ALERT_SNAPSHOT_KEY, JSON.stringify(value));
  } catch (error) {
    console.warn("保存价格快照失败", error);
  }
}

export function PriceAlertBanner({ locale, pricesUrl, alertsHref }: PriceAlertBannerProps) {
  useCollections();
  const t = createT(locale);
  const favorites = useStore($favorites);
  const [changes, setChanges] = useState<readonly PriceChange[]>([]);
  const [current, setCurrent] = useState<AlertPrices>({});
  const key = favorites.join(",");

  useEffect(() => {
    if (favorites.length === 0) return;
    let active = true;
    const cancel = whenIdle(() => {
      loadAlertPrices(pricesUrl)
        .then((prices) => {
          if (!active) return;
          const now = new Date().toISOString();
          const snapshot = readSnapshot();
          if (!snapshot) {
            writeSnapshot(nextSnapshot(null, prices, favorites, now));
            return;
          }
          const found = diffPrices(snapshot, prices, favorites);
          // 新收藏的模型静默补进快照（保留已变动模型的旧价，横幅关掉前不丢失）
          if (needsBackfill(snapshot, prices, favorites)) {
            const changed = new Set(found.map((c) => c.slug));
            const filled = nextSnapshot(snapshot, prices, favorites, snapshot.at);
            const kept = Object.fromEntries(
              Object.entries(filled.prices).map(([slug, price]) => [
                slug,
                changed.has(slug) ? (snapshot.prices[slug] ?? price) : price,
              ]),
            );
            writeSnapshot({ prices: kept, at: snapshot.at });
          }
          setCurrent(prices);
          setChanges(found);
        })
        .catch((error: unknown) => console.warn("价格提醒数据加载失败", error));
    });
    return () => {
      active = false;
      cancel();
    };
    // favorites 用 key 比较，避免数组引用变化导致重复请求
  }, [key, pricesUrl]);

  if (changes.length === 0) return null;

  const dismiss = () => {
    writeSnapshot(nextSnapshot(readSnapshot(), current, favorites, new Date().toISOString()));
    setChanges([]);
  };
  const items = changes.slice(0, SHOWN);
  const more = changes.length > SHOWN ? t("alerts.more", { count: changes.length }) : "";
  const sep = locale === "zh" ? "，" : ", ";

  return (
    <div
      role="status"
      className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-accent bg-accent-soft px-4 py-3 text-small"
      data-testid="price-alert"
    >
      <span className="font-medium">🔔 {t("alerts.banner", { count: changes.length })}</span>
      <span className="tabular">
        {items.map((c, i) => (
          <span key={c.slug}>
            {i > 0 && sep}
            {c.name} {/* 降价绿、涨价红，与全站的涨跌颜色一致 */}
            <span className={c.pct < 0 ? "text-down" : "text-up"}>
              {c.pct < 0 ? "↓" : "↑"}
              {formatPct(Math.abs(c.pct)).replace("+", "")}
            </span>
          </span>
        ))}
        {more}
      </span>
      <span className="ml-auto flex gap-3">
        <a className="link" href={alertsHref}>
          {t("alerts.view")}
        </a>
        <button type="button" className="link" onClick={dismiss} data-testid="price-alert-dismiss">
          {t("alerts.dismiss")}
        </button>
      </span>
    </div>
  );
}
