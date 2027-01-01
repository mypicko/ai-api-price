import { describe, expect, it } from "vitest";
import {
  fetchUmamiAnalytics,
  parseAnalyticsEnv,
  parseUmamiOutput,
  sshArgs,
  UMAMI_QUERY,
} from "../../src/admin/analytics";

const SITE = "484dceba-f687-467e-9693-d3d5402b7a17";
const CONFIG = { sshHost: "learn-server", websiteId: SITE, umamiDir: "/opt/umami" };

const output = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    daily: [
      { date: "2026-10-30", pv: 120, visits: 80 },
      { date: "2026-10-31", pv: 150, visits: 95 },
    ],
    visits: 170,
    paths: [{ label: "/", n: 60 }],
    referers: [
      { label: "www.google.com", n: 30 },
      { label: "", n: 5 },
    ],
    countries: [
      { label: "CN", n: 100 },
      { label: "SG", n: 3 },
      { label: null, n: 1 },
    ],
    ...overrides,
  }) + "\n";

describe("访问数据（自建 Umami）", () => {
  it("parseAnalyticsEnv：主机和网站 ID 都填才启用，缺项时说明缺什么，目录默认 /opt/umami", () => {
    expect(parseAnalyticsEnv({})).toEqual({
      ok: false,
      missing: ["UMAMI_SSH_HOST", "UMAMI_WEBSITE_ID"],
    });
    expect(parseAnalyticsEnv({ UMAMI_SSH_HOST: "learn-server", UMAMI_WEBSITE_ID: SITE })).toEqual({
      ok: true,
      config: CONFIG,
    });
  });

  it("parseAnalyticsEnv：拒绝可能注入命令的主机名、目录和不是 UUID 的网站 ID", () => {
    const base = { UMAMI_SSH_HOST: "learn-server", UMAMI_WEBSITE_ID: SITE };
    for (const env of [
      { ...base, UMAMI_SSH_HOST: "-oProxyCommand=touch x" },
      { ...base, UMAMI_SSH_HOST: "host;rm" },
      { ...base, UMAMI_WEBSITE_ID: "abc" },
      { ...base, UMAMI_DIR: "/opt/umami; reboot" },
      { ...base, UMAMI_DIR: "opt/umami" },
    ]) {
      const result = parseAnalyticsEnv(env);
      expect(result.ok).toBe(false);
      expect(result).toHaveProperty("invalid");
    }
  });

  it("parseUmamiOutput：每日浏览量和访问次数、来源（空来源记为直接访问）、国家代码转成中文名", () => {
    expect(parseUmamiOutput(output())).toEqual({
      daily: [
        { date: "2026-10-30", pageViews: 120, visits: 80 },
        { date: "2026-10-31", pageViews: 150, visits: 95 },
      ],
      totals: { pageViews: 270, visits: 170 },
      topPaths: [{ label: "/", count: 60 }],
      topReferers: [
        { label: "www.google.com", count: 30 },
        { label: "直接访问", count: 5 },
      ],
      topCountries: [
        { label: "中国", count: 100 },
        { label: "新加坡", count: 3 },
        { label: "（未知）", count: 1 },
      ],
      wechatVisits: 0,
      outbound: [],
    });
  });

  it("parseUmamiOutput：热门页面只留前 10；统计公众号落地页访问和 /go/ 站外点击", () => {
    const paths = [
      ...Array.from({ length: 12 }, (_, i) => ({ label: `/p${i}/`, n: 100 - i })),
      { label: "/changes/wechat/", n: 9 },
      { label: "/go/p-openrouter/", n: 7 },
      { label: "/go/v-alibaba/", n: 3 },
      { label: "/ai-api-price/go/p-openrouter/", n: 2 },
    ];
    const report = parseUmamiOutput(output({ paths }));
    expect(report.topPaths).toHaveLength(10);
    expect(report.wechatVisits).toBe(9);
    expect(report.outbound).toEqual([
      { label: "p-openrouter", count: 9 },
      { label: "v-alibaba", count: 3 },
    ]);
  });

  it("parseUmamiOutput：输出不是 JSON 或格式不对时给出中文错误", () => {
    expect(() => parseUmamiOutput("ERROR: relation does not exist")).toThrow(/没有返回 JSON/);
    expect(() => parseUmamiOutput('{"daily":1}')).toThrow(/格式和预期不一致/);
  });

  it("fetchUmamiAnalytics：用 BatchMode 的 ssh 在服务器上执行只读查询，查询从标准输入传入", async () => {
    const calls: { args: readonly string[]; input: string }[] = [];
    const report = await fetchUmamiAnalytics(CONFIG, {
      days: 30,
      runQuery: async (args, input) => {
        calls.push({ args, input });
        return output();
      },
    });
    expect(report.totals.pageViews).toBe(270);
    expect(calls[0]?.args).toEqual(sshArgs(CONFIG, 30));
    expect(calls[0]?.args.slice(0, 5)).toEqual([
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
      "learn-server",
    ]);
    expect(calls[0]?.args[5]).toBe(
      `cd /opt/umami && docker compose exec -T db psql -U umami -d umami -X -q -v site=${SITE} -v days=30`,
    );
    expect(calls[0]?.input).toBe(UMAMI_QUERY);
  });

  it("查询只读、只取聚合数据，不查 IP、城市这类个人信息", () => {
    expect(UMAMI_QUERY).not.toMatch(/\b(insert|update|delete|drop|alter|truncate)\b/i);
    expect(UMAMI_QUERY).not.toMatch(/\b(city|ip|hostname|distinct_id)\b/i);
    expect(UMAMI_QUERY).toContain("event_type = 1");
    expect(UMAMI_QUERY).toContain("Asia/Shanghai");
  });

  it("fetchUmamiAnalytics：天数不合法时直接报错；ssh 失败时把错误传出来", async () => {
    await expect(
      fetchUmamiAnalytics(CONFIG, { days: 0, runQuery: async () => "" }),
    ).rejects.toThrow(/统计天数/);
    await expect(
      fetchUmamiAnalytics(CONFIG, {
        days: 7,
        runQuery: async () => {
          throw new Error("ssh 退出码 255：Permission denied (publickey)");
        },
      }),
    ).rejects.toThrow(/Permission denied/);
  });
});

it("groups exposures and clicks by entry", () => {
  const r = parseUmamiOutput(
    output({
      events: [
        { label: "offer:view:video:p-demo", n: 10 },
        { label: "offer:click:video:p-demo", n: 2 },
      ],
    }),
  );
  expect(r.funnel).toEqual([{ key: "p-demo", source: "video", views: 10, clicks: 2 }]);
});

it("收益汇总保留零值，区间重叠即合并并记录区间，不重叠才忽略", async () => {
  const { withConversions } = await import("../../src/admin/conversions");
  const report = parseUmamiOutput(output());
  const data = {
    start: "2026-10-30",
    end: "2026-10-31",
    platforms: { "p-demo": { registrations: 0, commissionCny: 1.5 } },
  };
  const merged = withConversions(report, data);
  expect(merged.conversions?.get("p-demo")).toEqual(data.platforms["p-demo"]);
  expect(merged.conversionsPeriod).toEqual({ start: "2026-10-30", end: "2026-10-31" });
  const shifted = withConversions(report, { ...data, start: "2026-10-31", end: "2026-11-05" });
  expect(shifted.conversions?.get("p-demo")).toEqual(data.platforms["p-demo"]);
  expect(shifted.conversionsPeriod).toEqual({ start: "2026-10-31", end: "2026-11-05" });
  expect(
    withConversions(report, { ...data, start: "2026-08-01", end: "2026-09-30" }).conversions,
  ).toBeUndefined();
  expect(
    withConversions(report, { ...data, start: "2026-10-31", end: "2026-10-01" }).conversions,
  ).toBeUndefined();
});
