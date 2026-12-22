import type { ChangeEvent, HistoryFile, Offering } from "@aipb/shared";
import { describe, expect, it } from "vitest";
import { alertPrices } from "../src/lib/alert-data";
import { modelPayload } from "../src/lib/api";
import { boardTableRows } from "../src/lib/board-data";
import { cnIntlRows } from "../src/lib/cn-intl";
import { compareColumns } from "../src/lib/compare";
import { modelRssXml, sitemapPaths } from "../src/lib/endpoints";
import { allGaps, gapFor } from "../src/lib/gap";
import { scenarioRows } from "../src/lib/scenarios";
import {
  buildSiteModel,
  eventsFor,
  findModel,
  historyFor,
  movedOfficial,
  type ModelInfo,
  type SiteModel,
} from "../src/lib/site-model";
import { DEFAULT_FILTERS, filterRows, resolveModelSlugs } from "../src/lib/table";
import { versusPool } from "../src/lib/versus";
import { chartOfferings, toEventView } from "../src/lib/views";
import { fixtureData, NOW } from "./helpers";

type Def = readonly [
  platform: string,
  model: string,
  displayName: string,
  input: number,
  extra?: Partial<Offering>,
];

const PRO = "deepseek/deepseek-v4-pro";
const PRO_0813 = "deepseek/deepseek-v4-pro-0813";
const FLASH = "deepseek/deepseek-flash";
const FLASH_1214 = "deepseek/deepseek-v4.1-flash-1214";

/** 官方模型名不带版本、版本只在展示名里；其他平台每个版本一个 ID（2026-12-23 的真实情况） */
const DEEPSEEK: readonly Def[] = [
  ["official", "deepseek-v4-pro", "DeepSeek-V4-Pro-0813", 9, { currency: "CNY" }],
  ["openrouter", "deepseek-v4-pro", "DeepSeek V4 Pro 0423", 0.8],
  ["siliconflow", "deepseek-v4-pro", "DeepSeek-V4-Pro", 0.9],
  ["openrouter", "deepseek-v4-pro-0813", "DeepSeek V4 Pro 0813", 0.7],
  ["siliconflow", "deepseek-v4-pro-0813", "DeepSeek-V4-Pro-0813", 0.75],
  ["official", "deepseek-flash", "DeepSeek-V4.1-Flash-1214", 2, { currency: "CNY" }],
  ["openrouter", "deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash 1214", 0.15],
];

function build(defs: readonly Def[]): SiteModel {
  const data = fixtureData();
  const latest = data.latest;
  const base = latest?.offerings.find((o) => o.id === "openrouter:deepseek/deepseek-chat");
  if (!latest || !base) throw new Error("fixture");
  const added = defs.map(([platform, model, displayName, input, extra]): Offering => ({
    ...base,
    platform,
    model,
    modelSlug: `deepseek/${model}`,
    id: `${platform}:deepseek/${model}`,
    displayName,
    input,
    output: input * 3,
    contextWindow: 1_000_000,
    ...extra,
  }));
  const files = [...Map.groupBy(added, (o) => o.modelSlug)].map(
    ([modelSlug, list]): [string, HistoryFile] => [
      modelSlug,
      {
        modelSlug,
        series: Object.fromEntries(
          list.map((o) => [
            o.id,
            [
              {
                effectiveDate: "2026-10-01",
                input: o.input,
                output: o.output,
                cacheRead: null,
                cacheWrite: null,
              },
            ],
          ]),
        ),
      },
    ],
  );
  const events = added.map((o): ChangeEvent => ({
    id: `2026-10-17-${o.id}-1`,
    type: "new_model",
    offeringId: o.id,
    vendor: o.vendor,
    modelSlug: o.modelSlug,
    displayName: o.displayName,
    platform: o.platform,
    currency: o.currency,
    fields: [],
    confirmedFromQuarantine: false,
    detectedAt: "2026-10-17T00:00:00Z",
  }));
  return buildSiteModel(
    {
      ...data,
      latest: { ...latest, offerings: [...latest.offerings, ...added] },
      histories: new Map([...data.histories, ...files]),
      changeMonths: [...data.changeMonths, { month: "2026-10", events }],
    },
    NOW,
  );
}

const model = build(DEEPSEEK);
function page(slug: string): ModelInfo {
  const info = findModel(model, slug);
  if (!info) throw new Error(`没有模型页 ${slug}`);
  return info;
}
const ids = (m: SiteModel, slug: string) => findModel(m, slug)?.offerings.map((o) => o.id);

describe("按版本归页（DEV §3.39）", () => {
  it("官方价归到展示名里的版本那一页，同一张对比表不混用版本", () => {
    expect(ids(model, PRO)).toEqual([`openrouter:${PRO}`, `siliconflow:${PRO}`]);
    expect(findModel(model, PRO)?.displayName).toBe("DeepSeek V4 Pro 0423");
    expect(ids(model, PRO_0813)).toEqual([
      `official:${PRO}`,
      `openrouter:${PRO_0813}`,
      `siliconflow:${PRO_0813}`,
    ]);
    expect(findModel(model, PRO_0813)?.model).toBe("deepseek-v4-pro-0813");
    expect(ids(model, FLASH_1214)).toEqual([`official:${FLASH}`, `openrouter:${FLASH_1214}`]);
  });

  it("旧网址保留：只剩官方价的模型名仍有自己的页面，并指向带版本的页面", () => {
    expect(ids(model, FLASH)).toEqual([`official:${FLASH}`]);
    expect(findModel(model, FLASH)?.aliasOf).toBe(FLASH_1214);
    expect(findModel(model, PRO)?.aliasOf).toBeNull();
    expect(sitemapPaths(model)).toContain(`models/${FLASH}/`);
    expect(movedOfficial(model, PRO)).toEqual({ slug: PRO_0813, name: "DeepSeek-V4-Pro-0813" });
    expect(movedOfficial(model, FLASH)?.slug).toBe(FLASH_1214);
    expect(movedOfficial(model, PRO_0813)).toBeNull();
  });

  it("公开接口的报价 ID 和 modelSlug 不变，按版本归页只影响分组", () => {
    expect(model.offeringsById.get(`official:${PRO}`)?.modelSlug).toBe(PRO);
    const payload = modelPayload(model, page(PRO_0813)).data;
    expect(payload?.offerings.map((o) => o.id)).toContain(`official:${PRO}`);
    expect(Object.keys(payload?.history ?? {})).toContain(`official:${PRO}`);
  });

  it("官方换了新版本、别的平台还没有时，也不和旧版本混在一起", () => {
    const m = build(DEEPSEEK.filter(([, name]) => name === "deepseek-v4-pro"));
    expect(ids(m, PRO)).toEqual([`openrouter:${PRO}`, `siliconflow:${PRO}`]);
    expect(ids(m, PRO_0813)).toEqual([`official:${PRO}`]);
  });

  it("版本一致、没写版本、或只有第三方写了版本时不移动", () => {
    const same = build([
      ["official", "deepseek-v4-pro", "DeepSeek V4 Pro 0423", 9],
      ["openrouter", "deepseek-v4-pro", "DeepSeek V4 Pro 0423", 0.8],
    ]);
    expect(ids(same, PRO)).toHaveLength(2);
    const unknown = build([
      ["official", "deepseek-v4-pro", "DeepSeek-V4-Pro", 9],
      ["openrouter", "deepseek-v4-pro", "DeepSeek V4 Pro 0423", 0.8],
      ["openrouter", "deepseek-v4-pro-0423", "DeepSeek V4 Pro 0423", 0.8],
    ]);
    expect(ids(unknown, PRO)).toHaveLength(2);
  });

  it("走势和变动记录跟着报价走，不丢也不重复", () => {
    expect(Object.keys(historyFor(model, PRO))).not.toContain(`official:${PRO}`);
    expect(Object.keys(historyFor(model, PRO_0813))).toContain(`official:${PRO}`);
    expect(Object.keys(historyFor(model, FLASH))).toEqual([`official:${FLASH}`]);
    const chart = chartOfferings(model, page(PRO_0813), "zh");
    expect(chart[0]?.id).toBe(`official:${PRO}`);

    const eventIds = (slug: string) => eventsFor(model, slug).map((e) => e.offeringId);
    expect(eventIds(PRO)).not.toContain(`official:${PRO}`);
    expect(eventIds(PRO_0813)).toContain(`official:${PRO}`);
    expect(eventIds(FLASH)).toEqual([`official:${FLASH}`]);
    const views = model.events
      .filter((e) => e.offeringId === `official:${PRO}`)
      .map((e) => toEventView(model, e, "zh").modelSlug);
    expect(views).toEqual([PRO_0813]);
    const rss = modelRssXml(model, page(PRO_0813), "zh", "https://x.test", "/");
    expect(rss).toContain(`<guid isPermaLink="false">2026-10-17-official:${PRO}-1</guid>`);
    expect(rss).not.toContain(`<link>https://x.test/models/${PRO}/</link>`);
  });

  it("国内外价差显示在带版本的页面", () => {
    expect(gapFor(model, PRO)).toBeNull();
    expect(gapFor(model, FLASH)).toBeNull();
    for (const slug of [PRO_0813, FLASH_1214]) {
      expect(gapFor(model, slug)?.openrouter.id).toBe(`openrouter:${slug}`);
      expect(allGaps(model).filter((g) => g.modelSlug === slug)).toHaveLength(1);
      expect(cnIntlRows(model).filter((r) => r.modelSlug === slug)).toHaveLength(1);
    }
    const old = [PRO, FLASH];
    expect(allGaps(model).some((g) => old.includes(g.modelSlug))).toBe(false);
    expect(cnIntlRows(model).some((r) => old.includes(r.modelSlug))).toBe(false);
  });

  it("场景榜单和热门对比用带版本的页面，不收只有官方价的旧名字", () => {
    const chinese = scenarioRows(model, "chinese", 1000).map((r) => r.info.slug);
    expect(chinese).toContain(FLASH_1214);
    expect(chinese).toContain(PRO_0813);
    expect(chinese).not.toContain(FLASH);
    expect(chinese).not.toContain(PRO);
    const pool = versusPool(model, 1000).map((v) => v.info.slug);
    expect(pool).toContain(FLASH_1214);
    expect(pool).not.toContain(FLASH);
  });

  it("价格提醒：每页的最低价只来自本页，旧名字的提醒继续有效", () => {
    const prices = alertPrices(model);
    expect(prices[PRO]).toEqual(["DeepSeek V4 Pro 0423", 1.2]);
    expect(prices[PRO_0813]?.[1]).toBe(1.05);
    expect(prices[FLASH]).toBeDefined();
  });

  it("价格榜按版本聚合；旧收藏、旧筛选和旧对比链接仍能找到官方价", () => {
    const rows = boardTableRows(model, "zh");
    expect(rows.find((r) => r.id === `official:${PRO}`)?.modelSlug).toBe(PRO_0813);
    expect(rows.some((r) => r.modelSlug === FLASH)).toBe(false);
    expect(resolveModelSlugs(rows, [FLASH, PRO, "x/unknown"])).toEqual([
      FLASH_1214,
      PRO,
      "x/unknown",
    ]);
    const filtered = filterRows(rows, { ...DEFAULT_FILTERS, models: [FLASH] });
    expect(filtered.map((r) => r.modelSlug)).toEqual([FLASH_1214, FLASH_1214]);
    const { columns, missing } = compareColumns(rows, [FLASH, PRO]);
    expect(missing).toEqual([]);
    expect(columns.map((c) => c.slug)).toEqual([FLASH, PRO]);
    expect(columns[1]?.official).toBeNull();
  });
});
