import type { MediaRow } from "../src/lib/media";
import { expect, it } from "vitest";
import { groupByModel } from "../src/lib/aggregate";
import { boardTableRows } from "../src/lib/board-data";
import { fixtureModel } from "./helpers";
import { calcOfferings } from "../src/lib/views";
import { sitemapPaths } from "../src/lib/endpoints";
const m = fixtureModel();
it("keeps old prices out of rankings and estimates", () => {
  const r = boardTableRows(m, "zh")[0];
  if (!r) throw Error("fixture");
  const old = { ...r, id: "old", stale: true, blendedUsd: 0.001 };
  expect(
    groupByModel([old, { ...r, status: "active", stale: false, blendedUsd: 3 }])[0]?.best.id,
  ).toBe(r.id);
  expect(groupByModel([old])[0]?.best.blendedUsd).toBeNull();
  expect(
    calcOfferings({ ...m, offerings: m.offerings.map((o) => ({ ...o, stale: true })) }, "zh"),
  ).toHaveLength(0);
});
it("indexes buying pages", () => expect(sitemapPaths(m)).toContain("platforms/"));
it("matches tiers exactly and accounts for segment minimums", async () => {
  const { estimate } = await import("../src/lib/buying");
  const r = { tiers: [{ label: "720p", cny: 2 }], cny: [1] } as unknown as MediaRow;
  expect(estimate(r, "1080p", "cny", 12, 2, 10, 5, 0, 0)).toBeNull();
  expect(estimate(r, "720p", "cny", 12, 2, 10, 5, 0, 0)?.total).toBe(60);
});
it("enforces plan budget", async () => {
  const { recommend } = await import("../src/lib/buying");
  const { toPlanRows } = await import("../src/lib/plans");
  expect(recommend(toPlanRows(m, m.data.plans, "zh"), "cny", 0, "", "", "", 10)).toEqual([]);
});
