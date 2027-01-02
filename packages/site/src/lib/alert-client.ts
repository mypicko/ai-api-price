/**
 * 浏览器端读取 data/prices.json（DEV §3.37）。
 * 价格提醒横幅（PriceAlertBanner.astro）和提醒页（AlertsTool.tsx）共用，同一页面只取一次。
 */
import { parseAlertPrices, type AlertPrices } from "./alerts";

let pricesPromise: Promise<AlertPrices> | null = null;

/** 同一页面只取一次；失败后清掉缓存，下次可以重试 */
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
