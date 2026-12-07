/**
 * 价格变动提醒（DEV §3.37），不需要后端：
 * - 构建时生成 data/prices.json：每个在售模型的名称和最低混合价（USD，与场景榜单同口径）
 * - 浏览器里给收藏的模型存一份价格快照（localStorage aipb.alerts），下次打开网站时对比，有变化就提示
 * - 提醒页 /alerts/ 把收藏的模型整理成 RSS 地址和 OPML 文件，可导入 RSS 阅读器或转发到邮箱 / 群机器人
 * 浏览器端运行的部分不能引入 zod。
 */
export const ALERT_PRICES_PATH = "data/prices.json";
export const ALERT_SNAPSHOT_KEY = "aipb.alerts";
/** 变化不到 1% 不提醒（汇率换算的小波动） */
export const ALERT_THRESHOLD = 0.01;
export const MAX_SNAPSHOT = 200;

/** slug → [展示名, 最低混合价 USD] */
export type AlertPrices = Readonly<Record<string, readonly [string, number]>>;

export interface Snapshot {
  /** slug → 上次看到的最低混合价（USD） */
  readonly prices: Readonly<Record<string, number>>;
  readonly at: string;
}

export interface PriceChange {
  readonly slug: string;
  readonly name: string;
  readonly from: number;
  readonly to: number;
  /** (to - from) / from */
  readonly pct: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** localStorage 里的快照；损坏、格式不对时返回 null（当作第一次） */
export function parseSnapshot(raw: string | null): Snapshot | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !isRecord(value["prices"]) || typeof value["at"] !== "string")
      return null;
    const prices = Object.fromEntries(
      Object.entries(value["prices"])
        .filter((entry): entry is [string, number] => positive(entry[1]))
        .slice(0, MAX_SNAPSHOT),
    );
    return { prices, at: value["at"] };
  } catch {
    return null;
  }
}

/** prices.json 的内容；格式不对的条目丢掉 */
export function parseAlertPrices(value: unknown): AlertPrices {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, [string, number]] =>
        Array.isArray(entry[1]) &&
        entry[1].length === 2 &&
        typeof entry[1][0] === "string" &&
        positive(entry[1][1]),
    ),
  );
}

/** 收藏的模型里，和快照相比价格变了的（不含快照里没有的、现在已无报价的），降价在前 */
export function diffPrices(
  snapshot: Snapshot,
  current: AlertPrices,
  favorites: readonly string[],
  threshold = ALERT_THRESHOLD,
): readonly PriceChange[] {
  return favorites
    .flatMap((slug) => {
      const from = snapshot.prices[slug];
      const now = current[slug];
      if (from === undefined || now === undefined) return [];
      const to = now[1];
      const pct = (to - from) / from;
      return Math.abs(pct) >= threshold ? [{ slug, name: now[0], from, to, pct }] : [];
    })
    .toSorted((a, b) => a.pct - b.pct || a.slug.localeCompare(b.slug));
}

/** 新快照：收藏的模型都记上当前价格；已经没有报价的保留旧值，等它恢复时还能对比 */
export function nextSnapshot(
  previous: Snapshot | null,
  current: AlertPrices,
  favorites: readonly string[],
  now: string,
): Snapshot {
  const prices = Object.fromEntries(
    favorites.slice(0, MAX_SNAPSHOT).flatMap((slug) => {
      const price = current[slug]?.[1] ?? previous?.prices[slug];
      return price === undefined ? [] : [[slug, price] as const];
    }),
  );
  return { prices, at: now };
}

/** 快照里缺了某个收藏（新收藏的模型）时，要静默补上 */
export function needsBackfill(
  snapshot: Snapshot,
  current: AlertPrices,
  favorites: readonly string[],
): boolean {
  return favorites.some(
    (slug) => snapshot.prices[slug] === undefined && current[slug] !== undefined,
  );
}

function escapeXmlAttr(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export interface FeedRef {
  readonly title: string;
  readonly url: string;
}

/** OPML：RSS 阅读器通用的订阅列表格式 */
export function buildOpml(title: string, feeds: readonly FeedRef[]): string {
  const outlines = feeds
    .map(
      (f) =>
        `    <outline type="rss" text="${escapeXmlAttr(f.title)}" title="${escapeXmlAttr(f.title)}" xmlUrl="${escapeXmlAttr(f.url)}"/>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>${escapeXmlAttr(title)}</title></head>\n  <body>\n${outlines}\n  </body>\n</opml>\n`;
}
