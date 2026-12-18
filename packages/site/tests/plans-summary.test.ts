import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlans } from "../src/lib/load-data";
import { breakEven, DEFAULT_ASSUMPTIONS, toPlanRows } from "../src/lib/plans";
import { planSummary } from "../src/lib/plans-summary";
import { fixtureModel } from "./helpers";

const model = fixtureModel();
const rows = toPlanRows(model, loadPlans(join(__dirname, "fixtures", "plans")), "zh");

describe("plans-summary：套餐页要点", () => {
  it("统计厂商和套餐数量，挑出最便宜的套餐", () => {
    const s = planSummary(rows);
    expect(s.plans).toBe(rows.length);
    expect(s.providers).toBe(new Set(rows.map((r) => r.providerId)).size);
    expect(s.cheapest?.row.id).toBe("glm-lite");
  });

  it("国内、海外各自最便宜的套餐", () => {
    const s = planSummary(rows);
    expect(s.cheapestCn?.row.region).toBe("cn");
    expect(s.cheapestIntl?.row.region).toBe("intl");
    expect(s.cheapestIntl?.row.id).toBe("copilot-pro");
  });

  it("最容易回本 = 回本次数最少；算不出回本次数的套餐不参与", () => {
    const s = planSummary(rows);
    const counts = rows
      .map((r) => breakEven(r, DEFAULT_ASSUMPTIONS)?.perMonth)
      .filter((n): n is number => n !== undefined);
    expect(s.easiestBreakEven?.perMonth).toBe(Math.min(...counts));
    const noModel = rows.map((r) => ({ ...r, model: null }));
    expect(planSummary(noModel).easiestBreakEven).toBeNull();
    expect(planSummary(noModel).cheapest?.perMonth).toBeNull();
  });

  it("没有套餐时各项为空", () => {
    expect(planSummary([])).toEqual({
      providers: 0,
      plans: 0,
      cheapest: null,
      cheapestCn: null,
      cheapestIntl: null,
      easiestBreakEven: null,
    });
  });
});
