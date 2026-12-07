import { describe, expect, it } from "vitest";
import { alertPrices, alertPricesResponse } from "../src/lib/alert-data";
import {
  buildOpml,
  diffPrices,
  MAX_SNAPSHOT,
  needsBackfill,
  nextSnapshot,
  parseAlertPrices,
  parseSnapshot,
  type AlertPrices,
} from "../src/lib/alerts";
import { feedUrl } from "../src/components/AlertsTool";
import { fixtureModel, withOfferings } from "./helpers";

const CURRENT: AlertPrices = {
  "a/down": ["Down", 0.8],
  "a/up": ["Up", 2.2],
  "a/same": ["Same", 1.005],
  "a/new": ["New", 3],
};
const SNAP = {
  prices: { "a/down": 1, "a/up": 2, "a/same": 1, "a/gone": 5 },
  at: "2026-12-01T00:00:00Z",
};

describe("价格变动提醒（DEV §3.37）", () => {
  it("快照解析：损坏、格式不对返回 null；非正数价格丢掉；最多 200 条", () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot("{bad")).toBeNull();
    expect(parseSnapshot("[]")).toBeNull();
    expect(parseSnapshot(JSON.stringify({ prices: {}, at: 1 }))).toBeNull();
    expect(
      parseSnapshot(JSON.stringify({ prices: { a: 1, b: -1, c: "x", d: 0 }, at: "t" })),
    ).toEqual({
      prices: { a: 1 },
      at: "t",
    });
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`m/${i}`, 1]));
    expect(
      Object.keys(parseSnapshot(JSON.stringify({ prices: many, at: "t" }))?.prices ?? {}),
    ).toHaveLength(MAX_SNAPSHOT);
  });

  it("prices.json 解析：只收 [名称, 正数]", () => {
    expect(parseAlertPrices(null)).toEqual({});
    expect(parseAlertPrices([])).toEqual({});
    expect(
      parseAlertPrices({ ok: ["A", 1], bad1: ["A"], bad2: [1, 1], bad3: ["A", 0], bad4: "x" }),
    ).toEqual({
      ok: ["A", 1],
    });
  });

  it("对比：只看收藏的；变化不到 1% 不提醒；快照里没有或已无报价的跳过；降价在前", () => {
    const favs = ["a/up", "a/down", "a/same", "a/new", "a/gone"];
    const changes = diffPrices(SNAP, CURRENT, favs);
    expect(changes.map((c) => c.slug)).toEqual(["a/down", "a/up"]);
    expect(changes[0]).toMatchObject({ name: "Down", from: 1, to: 0.8 });
    expect(changes[0]?.pct).toBeCloseTo(-0.2);
    expect(changes[1]?.pct).toBeCloseTo(0.1);
    expect(diffPrices(SNAP, CURRENT, ["a/down"], 0.5)).toEqual([]);
    expect(diffPrices(SNAP, CURRENT, [])).toEqual([]);
  });

  it("新快照：记当前价；已无报价的保留旧值；只收收藏的", () => {
    const next = nextSnapshot(SNAP, CURRENT, ["a/down", "a/gone", "a/new", "a/none"], "now");
    expect(next).toEqual({ prices: { "a/down": 0.8, "a/gone": 5, "a/new": 3 }, at: "now" });
    expect(nextSnapshot(null, CURRENT, ["a/up"], "now").prices).toEqual({ "a/up": 2.2 });
  });

  it("新收藏的模型需要补进快照", () => {
    expect(needsBackfill(SNAP, CURRENT, ["a/new"])).toBe(true);
    expect(needsBackfill(SNAP, CURRENT, ["a/down", "a/none"])).toBe(false);
  });

  it("OPML：转义特殊字符，每个订阅一行", () => {
    const opml = buildOpml('T & "x"', [
      { title: "A<b>", url: "https://x/a?x=1&y=2" },
      { title: "B", url: "https://x/b" },
    ]);
    expect(opml).toContain("<title>T &amp; &quot;x&quot;</title>");
    expect(opml).toContain('text="A&lt;b&gt;"');
    expect(opml).toContain('xmlUrl="https://x/a?x=1&amp;y=2"');
    expect(opml.match(/<outline /g)).toHaveLength(2);
    expect(opml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it("订阅地址：中文无前缀，英文加 en/", () => {
    expect(feedUrl("https://s.top/", "zh", "openai/gpt-5")).toBe(
      "https://s.top/models/openai/gpt-5/rss.xml",
    );
    expect(feedUrl("https://s.io/base/", "en", "openai/gpt-5")).toBe(
      "https://s.io/base/en/models/openai/gpt-5/rss.xml",
    );
  });

  it("prices.json：在售付费最低价（6 位有效数字）；只有免费价、过期的不收", async () => {
    const model = withOfferings([
      { vendor: "openai", model: "alert-x", input: 1, output: 4 },
      { vendor: "openai", model: "alert-x", platform: "openrouter", input: 0.5, output: 2 },
      { vendor: "openai", model: "alert-free", isFree: true, input: 0, output: 0 },
      { vendor: "openai", model: "alert-stale", input: 1, output: 1, stale: true },
    ]);
    const prices = alertPrices(model);
    expect(prices["openai/alert-x"]).toEqual(["alert-x", 0.875]);
    expect(prices["openai/alert-free"]).toBeUndefined();
    expect(prices["openai/alert-stale"]).toBeUndefined();
    const res = alertPricesResponse(fixtureModel());
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    const body = parseAlertPrices(await res.json());
    expect(Object.keys(body).length).toBeGreaterThan(5);
  });
});
