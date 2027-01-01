/**
 * 本地后台页面：概览、访问数据、MCP 使用情况、抓取状态、告警和隔离区、变动趋势、数据质量。
 */
import { formatPct } from "@aipb/shared";
import type { Dashboard, NamedWarning } from "./dashboard";
import { badge, barChart, esc, page, section, stat, table, type Tone } from "./html";
import type { RankItem, TrafficReport } from "./analytics";

/** 详细列表最多显示的行数，其余折叠 */
export const MAX_DETAIL_ROWS = 50;

const RESULT_TONE: Readonly<Record<string, Tone>> = {
  success: "ok",
  partial: "warn",
  failed: "bad",
};
const RESULT_LABEL: Readonly<Record<string, string>> = {
  success: "成功",
  partial: "部分失败",
  failed: "失败",
};
const SOURCE_LABEL: Readonly<Record<string, [string, Tone]>> = {
  ok: ["正常", "ok"],
  failed: ["失败", "bad"],
  rejected: ["被拒绝", "warn"],
};

/** ISO 时间 → 北京时间「2026-10-31 20:01」 */
export function beijingTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} 秒`;
const num = (value: number): string => `<span class="num">${value.toLocaleString("zh-CN")}</span>`;

function limited<T>(items: readonly T[], render: (shown: readonly T[]) => string): string {
  if (items.length <= MAX_DETAIL_ROWS) return render(items);
  return `${render(items.slice(0, MAX_DETAIL_ROWS))}<p class="note">只显示前 ${MAX_DETAIL_ROWS} 条，共 ${items.length} 条</p>`;
}

function overview(d: Dashboard): string {
  const failed = d.sources.filter((s) => s.status !== "ok").length;
  const runLabel = d.run ? (RESULT_LABEL[d.run.result] ?? d.run.result) : "—";
  const stats = [
    stat("模型", d.summary.models),
    stat("在售报价", d.summary.offerings),
    stat("平台", d.summary.platforms),
    stat("厂商", d.summary.vendors),
    stat("已下架报价", d.summary.removed),
    stat(
      "数据源",
      `${d.sources.length - failed}/${d.sources.length}`,
      failed > 0 ? `${failed} 个失败` : "",
    ),
    stat("告警", d.warnings.length),
    stat("隔离区", d.quarantine.length),
  ].join("");
  const run = d.run
    ? `最近一次运行：${esc(beijingTime(d.run.finishedAt))}（北京时间） ${badge(runLabel, RESULT_TONE[d.run.result] ?? "muted")} 耗时 ${esc(seconds(d.run.durationMs))}`
    : "还没有运行记录";
  const fx = d.usdCny === null ? "" : ` · 汇率 1 USD = ${esc(d.usdCny)} CNY（${esc(d.fxDate)}）`;
  return section(
    "overview",
    "概览",
    `<p class="note">${run}${fx}</p><div class="stats">${stats}</div>`,
  );
}

function rankTable(title: string, items: readonly RankItem[], unit = "浏览量"): string {
  return `<div><h3>${esc(title)}</h3>${table(
    ["", unit],
    items.map((i) => [esc(i.label), num(i.count)]),
  )}</div>`;
}

function funnel(r: TrafficReport) {
  const totals = new Map<string, { views: number; clicks: number }>();
  for (const row of r.funnel ?? []) {
    const x = totals.get(row.key) ?? { views: 0, clicks: 0 };
    x.views += row.views;
    x.clicks += row.clicks;
    totals.set(row.key, x);
  }
  for (const key of r.conversions?.keys() ?? [])
    if (!totals.has(key)) totals.set(key, { views: 0, clicks: 0 });
  const stats = (x: { views: number; clicks: number }) => [
    num(x.views),
    num(x.clicks),
    x.views ? ((100 * x.clicks) / x.views).toFixed(1) + "%" : "—",
  ];
  const byProvider = table(
    ["平台", "曝光", "点击", "点击率", "注册", "佣金（元）", "每点击收益（元）"],
    [...totals].map(([key, x]) => {
      const c = r.conversions?.get(key);
      return [
        esc(key),
        ...(x.views || x.clicks ? stats(x) : ["—", "—", "—"]),
        String(c?.registrations ?? "—"),
        c?.commissionCny?.toFixed(2) ?? "—",
        x.clicks && c?.commissionCny !== undefined ? (c.commissionCny / x.clicks).toFixed(3) : "—",
      ];
    }),
  );
  const from = r.daily[0]?.date ?? "";
  const to = r.daily.at(-1)?.date ?? "";
  const p = r.conversionsPeriod;
  const convNote = p
    ? `注册与佣金为手工汇总（${esc(p.start)}～${esc(p.end)}）` +
      (p.start === from && p.end === to
        ? "，与访问数据同周期"
        : `，与访问数据区间（${esc(from)}～${esc(to)}）不同，每点击收益仅供参考`) +
      "；"
    : "注册与佣金尚未提供，缺失显示 —；";
  return (
    "<h3>平台转化</h3>" +
    `<p class="note">同一页面每个入口、平台各计一次曝光和点击。链接可见至少一半或被点击时计曝光。${convNote}每点击收益为周期估算。</p>` +
    byProvider +
    "<details><summary>按入口查看</summary>" +
    table(
      ["平台", "入口", "曝光", "点击", "点击率"],
      (r.funnel ?? []).map((x) => [esc(x.key), esc(x.source), ...stats(x)]),
    ) +
    "</details>"
  );
}
function traffic(d: Dashboard): string {
  const t = d.traffic;
  if (t.kind === "unconfigured") {
    const body = `<p class="note">还没有配置访问数据。在项目根目录的 <code>.env</code> 里填写：${t.missing.map((k) => `<code>${esc(k)}</code>`).join("、")}，然后刷新页面。获取方法见 DEV_DOCUMENT §8.7。</p>`;
    return section("traffic", "访问数据", body);
  }
  if (t.kind === "error")
    return section("traffic", "访问数据", `<p>${badge("获取失败", "bad")} ${esc(t.message)}</p>`);
  const r = t.report;
  const stats = [
    stat(`近 ${t.days} 天浏览量`, r.totals.pageViews),
    stat(`近 ${t.days} 天访问次数`, r.totals.visits),
    stat("日均浏览量", Math.round(r.totals.pageViews / Math.max(1, r.daily.length))),
    stat("公众号带来的浏览", r.wechatVisits),
    stat(
      "站外点击",
      r.outbound.reduce((n, o) => n + o.count, 0),
    ),
  ].join("");
  const chart = barChart(
    r.daily.map((day) => ({ label: day.date, values: { pageViews: day.pageViews } })),
    [{ key: "pageViews", label: "浏览量", color: "#2563eb" }],
  );
  const ranks = `<div class="grid2">${rankTable("热门页面", r.topPaths)}${rankTable("访问来源", r.topReferers)}${rankTable("国家/地区", r.topCountries)}${rankTable("站外点击（v- 厂商官方，p- 第三方平台）", r.outbound)}</div>`;
  return section(
    "traffic",
    "访问数据",
    `<div class="stats">${stats}</div>${chart}${funnel(r)}${ranks}`,
    "数据来自自建 Umami（经 SSH 只读查询，北京时间），结果缓存 10 分钟；地址后加 ?refresh=1 强制刷新。公众号带来的浏览 = 「阅读原文」落地页 /changes/wechat/ 的浏览量；站外点击 = 经 /go/ 跳转页去各平台官网的次数（含长尾页面）。",
  );
}

function mcp(d: Dashboard): string {
  const m = d.mcp;
  if (m.kind === "unconfigured")
    return section("mcp", "MCP 使用情况", `<p class="note">配置好上面的访问数据后显示。</p>`);
  if (m.kind === "error")
    return section("mcp", "MCP 使用情况", `<p>${badge("获取失败", "bad")} ${esc(m.message)}</p>`);
  const u = m.usage;
  const stats = [
    stat("带标识的请求", u.totals.tagged),
    stat("带标识的来源（约）", u.sources.tagged),
    stat("疑似旧版的请求", u.totals.legacy),
    stat("疑似旧版的来源（约）", u.sources.legacy),
  ].join("");
  const chart = barChart(
    u.daily.map((day) => ({
      label: day.date,
      values: { tagged: day.tagged, legacy: day.legacy },
    })),
    [
      { key: "tagged", label: "带标识", color: "#2563eb" },
      { key: "legacy", label: "疑似旧版", color: "#9ca3af" },
    ],
  );
  return section(
    "mcp",
    `MCP 使用情况（近 ${u.daily.length} 天）`,
    `<div class="stats">${stats}</div>${chart}${rankTable("版本（带标识的请求）", u.versions, "请求数")}`,
    "数据来自国内站的 nginx 日志，服务器只保留约两周。MCP 每次启动或满 1 小时才重新读一次数据，所以请求数不等于提问次数；来源按不同 IP 估算。0.1.3 起才有专属标识，「疑似旧版」是标识为 node 的请求，可能混有别人的程序。改读 GitHub 镜像的请求看不到，自己测试的请求也算在内。",
  );
}

function sources(d: Dashboard): string {
  const rows = d.sources.map((s) => {
    const [label, tone] = SOURCE_LABEL[s.status] ?? [s.status, "muted"];
    const failures =
      s.consecutiveFailures > 0
        ? badge(`连续 ${s.consecutiveFailures} 次`, s.consecutiveFailures >= 3 ? "bad" : "warn")
        : "";
    const error = s.errorCode ? `<code>${esc(s.errorCode)}</code> ${esc(s.errorMessage)}` : "";
    return [
      `<code>${esc(s.id)}</code>`,
      esc(s.kind),
      `${badge(label, tone)} ${failures}`,
      num(s.offeringCount),
      esc(seconds(s.durationMs)),
      esc(beijingTime(s.lastSuccessAt)),
      error,
    ];
  });
  return section(
    "sources",
    "抓取状态",
    table(["数据源", "类型", "状态", "报价数", "耗时", "上次成功", "错误"], rows),
    "失败的数据源排在最前面；连续失败 3 次以上标红。",
  );
}

function warningRows(items: readonly NamedWarning[]): readonly (readonly string[])[] {
  return items.map((w) => [
    `<code>${esc(w.code)}</code>`,
    esc(w.name ?? w.offeringId ?? w.sourceId),
    esc(w.message),
  ]);
}

function warnings(d: Dashboard): string {
  const groups = table(
    ["代码", "含义", "条数"],
    d.warningGroups.map((g) => [`<code>${esc(g.code)}</code>`, esc(g.label), num(g.count)]),
  );
  const details =
    d.warnings.length === 0
      ? ""
      : `<details><summary>查看全部 ${d.warnings.length} 条告警</summary>${limited(d.warnings, (shown) => table(["代码", "模型 / 数据源", "说明"], warningRows(shown)))}</details>`;
  const quarantine = table(
    ["报价", "变动字段", "首次发现", "最近一次"],
    d.quarantine.map((q) => [
      esc(q.name ?? q.offeringId),
      esc(q.fields.map((f) => `${f.field} ${formatPct(f.pct)}`).join("，")),
      esc(beijingTime(q.firstSeenAt)),
      esc(beijingTime(q.lastSeenAt)),
    ]),
  );
  return section(
    "warnings",
    "告警和隔离区",
    `${groups}${details}<h3>隔离区（价格突变，暂扣待确认）</h3>${quarantine}`,
    "来自最近一次运行的 status.json。",
  );
}

function trend(d: Dashboard): string {
  const total = (key: "price_down" | "price_up" | "new_model" | "removed") =>
    d.trend.reduce((n, t) => n + t[key], 0);
  const stats = [
    stat("降价", total("price_down")),
    stat("涨价", total("price_up")),
    stat("新模型", total("new_model")),
    stat("下架", total("removed")),
  ].join("");
  const chart = barChart(
    d.trend.map((t) => ({
      label: t.date,
      values: {
        price_down: t.price_down,
        price_up: t.price_up,
        new_model: t.new_model,
        removed: t.removed,
      },
    })),
    [
      { key: "price_down", label: "降价", color: "#16a34a" },
      { key: "price_up", label: "涨价", color: "#dc2626" },
      { key: "new_model", label: "新模型", color: "#2563eb" },
      { key: "removed", label: "下架", color: "#9ca3af" },
    ],
  );
  return section(
    "trend",
    `变动趋势（近 ${d.trend.length} 天）`,
    `<div class="stats">${stats}</div>${chart}`,
    "鼠标停在柱子上可以看当天的具体数字。",
  );
}

function quality(d: Dashboard): string {
  const q = d.quality;
  const outliers = limited(q.outliers, (shown) =>
    table(
      ["模型", "说明"],
      shown.map((w) => [esc(w.name ?? w.offeringId), esc(w.message)]),
    ),
  );
  const stale = limited(q.stale, (shown) =>
    table(
      ["报价", "平台", "状态", "连续缺失"],
      shown.map((o) => [
        esc(o.displayName),
        esc(d.platformName(o.platform)),
        esc(o.status),
        `${num(o.missingDays)} 天`,
      ]),
    ),
  );
  const dups = limited(q.duplicates, (shown) =>
    table(
      ["厂商", "疑似同一模型的不同 ID"],
      shown.map((g) => [
        esc(d.vendorName(g.vendor)),
        g.slugs.map((s) => `<code>${esc(s)}</code>`).join("<br>"),
      ]),
    ),
  );
  const byVendor = new Map<string, number>();
  for (const o of q.rawNames) byVendor.set(o.vendor, (byVendor.get(o.vendor) ?? 0) + 1);
  const rawSummary = table(
    ["厂商", "条数"],
    [...byVendor].toSorted((a, b) => b[1] - a[1]).map(([v, n]) => [esc(d.vendorName(v)), num(n)]),
  );
  const rawList =
    q.rawNames.length === 0
      ? ""
      : `<details><summary>查看明细</summary>${limited(q.rawNames, (shown) =>
          table(
            ["展示名", "平台"],
            shown.map((o) => [
              `<code>${esc(o.displayName)}</code>`,
              esc(d.platformName(o.platform)),
            ]),
          ),
        )}</details>`;
  const body = [
    `<h3>OpenRouter 异常低价（${q.outliers.length}）</h3><p class="note">比同模型其它平台中位数低 3 倍以上、且低于所有平台的 OpenRouter 价（V9），网站价差榜已跳过。</p>${outliers}`,
    `<h3>过期报价（${q.stale.length}）</h3><p class="note">连续几天没抓到、网站上沿用旧值的报价。</p>${stale}`,
    `<h3>疑似重复的模型（${q.duplicates.length}）</h3><p class="note">同一厂商下写法相近的模型 ID（如 2p5 / 2.5、带不带 -instruct），需要人工确认是不是同一个模型，是的话加到 config/aliases.yaml。</p>${dups}`,
    `<h3>展示名是原始 ID（${q.rawNames.length}）</h3><p class="note">数据源没给好看的名字，网站上直接显示 ID（如 gpt-6-rosalind）。</p>${rawSummary}${rawList}`,
  ].join("");
  return section("quality", "数据质量", body);
}

export function renderDashboard(d: Dashboard): string {
  const meta = `数据日期 ${esc(d.dataDate)} · 生成于 ${esc(beijingTime(d.generatedAt))}（北京时间） · 只在本机运行，只读`;
  return page(
    "AI API 价格榜 · 本地后台",
    meta,
    [overview(d), traffic(d), mcp(d), sources(d), warnings(d), trend(d), quality(d)].join(""),
  );
}
