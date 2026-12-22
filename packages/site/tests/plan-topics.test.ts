import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlans } from "../src/lib/load-data";
import {
  PLAN_TOPICS,
  topicAffiliateHref,
  topicRefunds,
  topicResult,
  topicSections,
  type TopicResult,
} from "../src/lib/plan-topics";
import { TOPIC_BREAK_EVEN_NOTE, TOPIC_COPY, topicConclusion } from "../src/lib/plan-topics-copy";
import { DEFAULT_ASSUMPTIONS, toPlanRows, type PlanRow } from "../src/lib/plans";
import { fixtureModel } from "./helpers";

const rows = toPlanRows(fixtureModel(), loadPlans(join(__dirname, "fixtures", "plans")), "zh");
const TODAY = "2026-10-20";

function rowById(id: string): PlanRow {
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Error("fixture");
  return row;
}
const glm = rowById("glm-lite");
const copilot = rowById("copilot-pro");

const ids = (r: TopicResult) => r.rows.map((x) => x.row.id);
const at = (id: string, cny: number): PlanRow => ({ ...glm, id, monthly: { cny, usd: cny / 7 } });

describe("plan-topics：专题清单", () => {
  it("5 个专题，网址固定", () => {
    expect(PLAN_TOPICS.map((t) => [t.id, t.path])).toEqual([
      ["under-50", "plans/under-50/"],
      ["under-140", "plans/under-140/"],
      ["china", "plans/china/"],
      ["claude-code", "plans/claude-code/"],
      ["plan-or-api", "plans/plan-or-api/"],
    ]);
  });
});

describe("plan-topics：收录规则", () => {
  it("50 元以内：含 50 元，不含 50.01 元", () => {
    expect(ids(topicResult([at("b", 50.01), at("a", 50)], "under-50", TODAY))).toEqual(["a"]);
  });

  it("20 美元专题：汇率 7.2 时 20 美元的国际套餐仍在，国内 140.01 元的不在", () => {
    const intl = { ...copilot, id: "i", monthly: { usd: 20, cny: 144 } };
    const cn = { ...glm, id: "c", monthly: { usd: 19.4, cny: 140.01 } };
    expect(ids(topicResult([intl, cn], "under-140", TODAY))).toEqual(["i"]);
  });

  it("20 美元专题：国内含 140 元，国际不含超过 20 美元的", () => {
    const intl = { ...copilot, id: "i", monthly: { usd: 20.01, cny: 130 } };
    expect(ids(topicResult([intl, at("c", 140)], "under-140", TODAY))).toEqual(["c"]);
  });

  it("国产套餐每家只留最低档；Claude Code 专题不去重", () => {
    expect(ids(topicResult(rows, "china", TODAY))).toEqual(["glm-lite"]);
    expect(ids(topicResult(rows, "claude-code", TODAY))).toEqual(["glm-lite", "glm-unknown"]);
  });

  it("Claude Code 专题不收没有接入文档的国内套餐", () => {
    const noDoc = { ...glm, claudeCodeDoc: null };
    expect(topicResult([noDoc], "claude-code", TODAY).rows).toEqual([]);
  });

  it("买套餐还是按量付费：每家最低档，按回本次数升序", () => {
    const r = topicResult(rows, "plan-or-api", TODAY);
    expect([...ids(r)].sort()).toEqual(["copilot-pro", "glm-lite"]);
    const counts = r.rows.map((x) => x.perMonth as number);
    expect(counts).toEqual(counts.toSorted((a, b) => a - b));
  });

  it("计价模型缺失：不进按量对比，其他专题照常收录且回本次数为空", () => {
    const noModel = { ...at("a", 50), model: null };
    expect(topicResult([noModel], "plan-or-api", TODAY).rows).toEqual([]);
    expect(topicResult([noModel], "under-50", TODAY).rows).toEqual([
      { row: noModel, perMonth: null, perRequestUsd: null },
    ]);
    expect(topicResult([noModel], "under-50", TODAY).easiest).toBeNull();
  });
});

describe("plan-topics：排序和推荐", () => {
  it("三条推荐从本专题所列套餐里选", () => {
    const cheap = { ...at("cheap", 10), quotaKind: "unpublished" as const, model: null };
    const clear = at("clear", 20);
    const easy = {
      ...at("easy", 30),
      model: { slug: "m", displayName: "M", input: 1000, output: 1000, cacheRead: null },
    };
    const r = topicResult([at("out", 60), easy, clear, cheap], "under-50", TODAY);
    expect(ids(r)).toEqual(["cheap", "clear", "easy"]);
    expect(r.cheapest?.row.id).toBe("cheap");
    expect(r.clearest?.row.id).toBe("clear");
    expect(r.easiest?.row.id).toBe("easy");
  });

  it("只有未公开 / 相对额度的套餐时，不给「额度最清楚」", () => {
    const list = [
      { ...at("a", 10), quotaKind: "unpublished" as const },
      { ...at("b", 20), quotaKind: "relative" as const },
    ];
    expect(topicResult(list, "under-50", TODAY).clearest).toBeNull();
  });

  it("同价按名称排序，与输入顺序无关", () => {
    const yi = { ...at("yi", 40), name: "乙" };
    const jia = { ...at("jia", 40), name: "甲" };
    for (const list of [
      [yi, jia],
      [jia, yi],
    ]) {
      const r = topicResult(list, "under-50", TODAY);
      expect(ids(r)).toEqual(["jia", "yi"]);
      expect(r.cheapest?.row.id).toBe("jia");
      expect(r.clearest?.row.id).toBe("jia");
      expect(r.easiest?.row.id).toBe("jia");
      expect(ids(topicResult(list, "china", TODAY))).toEqual(["jia"]);
    }
  });

  it("推广链接不影响收录、排序和推荐", () => {
    const strip = (r: TopicResult) => [
      ids(r),
      r.cheapest?.row.id,
      r.clearest?.row.id,
      r.easiest?.row.id,
    ];
    for (const { id } of PLAN_TOPICS) {
      const none = rows.map((r) => ({ ...r, affiliateHref: null }));
      const all = rows.map((r) => ({ ...r, affiliateHref: "/go/s-x/" }));
      expect(strip(topicResult(all, id, TODAY))).toEqual(strip(topicResult(none, id, TODAY)));
    }
  });
});

describe("plan-topics：只有部分套餐有推广链接", () => {
  const from = (id: string, providerId: string, cny: number): PlanRow => ({
    ...at(id, cny),
    providerId,
  });
  const list = [from("a", "p1", 10), from("b", "p2", 20), from("c", "p3", 30)];

  it("给原本排最后的套餐加推广链接，收录、顺序和推荐都不变", () => {
    const summary = (r: TopicResult) => [
      ids(r),
      r.cheapest?.row.id,
      r.clearest?.row.id,
      r.easiest?.row.id,
    ];
    for (const { id } of PLAN_TOPICS) {
      const none = topicResult(list, id, TODAY);
      expect(none.rows.length).toBeGreaterThan(1);
      const last = ids(none).at(-1);
      const some = list.map((r) => (r.id === last ? { ...r, affiliateHref: "/go/s-x/" } : r));
      expect(summary(topicResult(some, id, TODAY))).toEqual(summary(none));
    }
  });
});

describe("plan-topics：文案和结论", () => {
  it("手写文案不含套餐价格", () => {
    for (const { id } of PLAN_TOPICS) {
      expect(TOPIC_COPY[id].faq.length).toBeGreaterThanOrEqual(2);
      for (const { q, a } of TOPIC_COPY[id].faq)
        expect(q + a).not.toMatch(/[¥$]\s*\d|\d\s*(元|美元)/);
    }
  });

  it("没有套餐时结论说明情况", () => {
    for (const { id } of PLAN_TOPICS)
      expect(topicConclusion(id, topicResult([], id, TODAY))).toBe("目前没有符合条件的套餐。");
  });

  const name = `${glm.providerName} ${glm.name}`;

  it("按价格的专题：数量、月费最低的套餐和原币种月费", () => {
    for (const id of ["under-50", "under-140", "claude-code"] as const)
      expect(topicConclusion(id, topicResult([at("a", 40), at("b", 50)], id, TODAY))).toBe(
        `本站收录 2 个，月费最低的是${name}，¥40.00/月。`,
      );
  });

  it("美元套餐的结论用美元价", () => {
    expect(topicConclusion("under-140", topicResult([copilot], "under-140", TODAY))).toBe(
      `本站收录 1 个，月费最低的是${copilot.providerName} ${copilot.name}，$10.00/月。`,
    );
  });

  it("夹具数据下 china、under-50、plan-or-api 的完整结论", () => {
    expect(topicConclusion("china", topicResult(rows, "china", TODAY))).toBe(
      "本站收录 1 种套餐，各取最低档，月费最低的是智谱 GLM Coding Plan Lite，¥49.00/月。",
    );
    expect(topicConclusion("under-50", topicResult(rows, "under-50", TODAY))).toBe(
      "本站收录 1 个，月费最低的是智谱 GLM Coding Plan Lite，¥49.00/月。",
    );
    expect(topicConclusion("plan-or-api", topicResult(rows, "plan-or-api", TODAY))).toBe(
      "GitHub Copilot Pro 最容易回本：每月用到约 210 次，就比按 Claude Sonnet 4.5 官方价按量付费便宜，前提是额度够用。用得比这少，通常先按量付费更合适。",
    );
  });

  it("套餐还是按量：说明最容易回本的套餐和次数", () => {
    const result = topicResult([glm], "plan-or-api", TODAY);
    const count = result.easiest?.perMonth?.toLocaleString("en-US");
    expect(topicConclusion("plan-or-api", result)).toBe(
      `${name} 最容易回本：每月用到约 ${count} 次，就比按 ${glm.model?.displayName} 官方价按量付费便宜，前提是额度够用。用得比这少，通常先按量付费更合适。`,
    );
  });
});

describe("plan-topics：回本次数说明", () => {
  it("数字来自 DEFAULT_ASSUMPTIONS", () => {
    const { inputTokens, outputTokens, cacheHitRate } = DEFAULT_ASSUMPTIONS;
    const parts = [
      `输入 ${inputTokens / 10_000} 万 tokens`,
      `输出 ${outputTokens.toLocaleString("en-US")} tokens`,
      `缓存命中 ${cacheHitRate * 100}%`,
    ];
    const faq = TOPIC_COPY["plan-or-api"].faq.map((x) => x.a).join("");
    for (const part of parts) {
      expect(TOPIC_BREAK_EVEN_NOTE).toContain(part);
      expect(faq).toContain(part);
    }
    expect(TOPIC_BREAK_EVEN_NOTE).toContain("次数少不代表更便宜。");
  });
});

describe("plan-topics：页面区块", () => {
  const refund = { text: "不支持退款", docUrl: "https://example.com/refund" };

  it("空专题不显示日期、推荐、表格和退订说明", () => {
    expect(topicSections(topicResult([], "china", TODAY))).toEqual({
      date: false,
      picks: false,
      table: false,
      refunds: false,
    });
  });

  it("有套餐时显示推荐和表格；没有任何退订说明时不显示该节", () => {
    const list = [{ ...at("a", 10), refund: null }];
    expect(topicSections(topicResult(list, "under-50", TODAY))).toEqual({
      date: true,
      picks: true,
      table: true,
      refunds: false,
    });
  });

  it("退订说明按提供方去重，并标出有没有缺失", () => {
    const list = [
      { ...at("a", 10), providerId: "p1", refund },
      { ...at("b", 20), providerId: "p1", refund },
    ];
    const full = topicRefunds(topicResult(list, "under-50", TODAY));
    expect(full.items).toEqual([{ name: glm.providerName, ...refund }]);
    expect(full.hasMissing).toBe(false);
    const other = { ...at("c", 30), providerId: "p2", refund: null };
    expect(topicRefunds(topicResult([...list, other], "under-50", TODAY)).hasMissing).toBe(true);
  });
});

describe("plan-topics：核对日期", () => {
  const dated = (verifiedAt: string) => ({ ...glm, verifiedAt });

  it("取所列套餐中最早的一个", () => {
    const list = [dated("2026-10-18"), { ...dated("2026-10-10"), id: "x" }];
    expect(topicResult(list, "under-50", TODAY).verifiedAt).toBe("2026-10-10");
  });

  it("相差 14 天不提示，15 天提示", () => {
    expect(topicResult([dated("2026-10-06")], "under-50", TODAY).stale).toBe(false);
    expect(topicResult([dated("2026-10-05")], "under-50", TODAY).stale).toBe(true);
  });

  it("没有套餐时各项为空", () => {
    expect(topicResult([], "china", TODAY)).toEqual({
      rows: [],
      cheapest: null,
      clearest: null,
      easiest: null,
      verifiedAt: null,
      stale: false,
    });
  });
});

describe("plan-topics：推广链接来源标记", () => {
  it("追加 from 参数", () => {
    expect(topicAffiliateHref("/x/go/s-bailian/", "china")).toBe(
      "/x/go/s-bailian/?from=plans-china",
    );
  });
});
