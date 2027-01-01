/**
 * 本地后台的访问数据：自建 Umami（stats.promptso.top，§3.27）的 PostgreSQL。
 * 通过 SSH 到服务器，在 Umami 的数据库容器里执行一条只读查询，返回一行 JSON（和学习站周报同一种做法）。
 * 不需要 Umami 的账号密码：用的是本机已经配好的 SSH 登录（只用密钥，不弹密码，BatchMode）。
 * 需要在 .env 里填 UMAMI_SSH_HOST（~/.ssh/config 里的主机名）和 UMAMI_WEBSITE_ID；UMAMI_DIR 可选，默认 /opt/umami。
 * 只做聚合统计，不查 IP、城市、session_id 这类能定位到个人的字段。
 */
import { spawn } from "node:child_process";
import { z } from "zod";

const TOP_LIMIT = 10;
/** 页面排行多取一些，用来从长尾里统计公众号落地页和 /go/ 跳转页 */
const PATH_LIMIT = 500;
const WECHAT_PATH = /\/changes\/wechat\/$/;
const GO_PATH = /\/go\/([\w.-]+)\/$/;
const TIMEOUT_MS = 30_000;
const DEFAULT_DIR = "/opt/umami";
/** 主机名只允许 ssh_config 别名或 user@host 这类字符，防止拼进命令行时被注入 */
const SSH_HOST = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,99}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REMOTE_DIR = /^\/[A-Za-z0-9._/-]{0,199}$/;

export interface AnalyticsConfig {
  readonly sshHost: string;
  readonly websiteId: string;
  readonly umamiDir: string;
}

export type AnalyticsEnvResult =
  | { readonly ok: true; readonly config: AnalyticsConfig }
  | { readonly ok: false; readonly missing: readonly string[] }
  | { readonly ok: false; readonly invalid: string };

export interface DailyTraffic {
  readonly date: string;
  readonly pageViews: number;
  readonly visits: number;
}

export interface RankItem {
  readonly label: string;
  readonly count: number;
}

export interface Funnel {
  key: string;
  source: string;
  views: number;
  clicks: number;
}
export interface TrafficReport {
  readonly funnel?: readonly Funnel[];
  readonly conversions?: ReadonlyMap<
    string,
    { registrations?: number | undefined; commissionCny?: number | undefined }
  >;
  /** 注册与佣金手工汇总覆盖的日期区间（见 conversions.ts） */
  readonly conversionsPeriod?: { readonly start: string; readonly end: string };

  readonly daily: readonly DailyTraffic[];
  readonly totals: { readonly pageViews: number; readonly visits: number };
  readonly topPaths: readonly RankItem[];
  readonly topReferers: readonly RankItem[];
  readonly topCountries: readonly RankItem[];
  /** 公众号「阅读原文」落地页 /changes/wechat/ 的浏览量 */
  readonly wechatVisits: number;
  /** 站外点击：/go/<key>/ 跳转页的浏览量，按 key 合计、降序 */
  readonly outbound: readonly RankItem[];
}

const REQUIRED_KEYS = ["UMAMI_SSH_HOST", "UMAMI_WEBSITE_ID"] as const;

export function parseAnalyticsEnv(
  env: Readonly<Record<string, string | undefined>>,
): AnalyticsEnvResult {
  const value = (key: string) => env[key]?.trim() ?? "";
  const missing = REQUIRED_KEYS.filter((key) => value(key) === "");
  if (missing.length > 0) return { ok: false, missing };
  const sshHost = value("UMAMI_SSH_HOST");
  const websiteId = value("UMAMI_WEBSITE_ID");
  const umamiDir = value("UMAMI_DIR") || DEFAULT_DIR;
  if (!SSH_HOST.test(sshHost))
    return { ok: false, invalid: "UMAMI_SSH_HOST 只能是 ~/.ssh/config 里的主机名或 user@host" };
  if (!UUID.test(websiteId))
    return { ok: false, invalid: "UMAMI_WEBSITE_ID 应为 Umami 网站 ID（UUID）" };
  if (!REMOTE_DIR.test(umamiDir))
    return { ok: false, invalid: "UMAMI_DIR 应为服务器上的绝对路径，例如 /opt/umami" };
  return { ok: true, config: { sshHost, websiteId, umamiDir } };
}

/**
 * 近 days 天（北京时间，含今天）的浏览量。event_type = 1 是页面浏览；访问次数 = 不同的 visit_id（Umami 按 30 分钟划分一次访问）。
 * 来源排除本站域名（站内跳转），没有来源的算「直接访问」。
 */
export const UMAMI_QUERY = String.raw`\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
with
b as (select ((now() at time zone 'Asia/Shanghai')::date + 1 - (:'days')::int) as start_day),
ev as (
  select e.session_id, e.visit_id, e.url_path, e.referrer_domain,
         (e.created_at at time zone 'Asia/Shanghai')::date as day
  from website_event e
  where e.website_id = (:'site')::uuid and e.event_type = 1
    and e.created_at >= ((select start_day from b)::timestamp at time zone 'Asia/Shanghai')
)
select json_build_object(
  'events', (select coalesce(json_agg(json_build_object('label', k, 'n', n)), '[]')
    from (select event_name k,count(*) n from website_event
      where website_id = (:'site')::uuid and event_type = 2 and event_name like 'offer:%'
      and created_at >= ((select start_day from b)::timestamp at time zone 'Asia/Shanghai') group by event_name) x),
  'outbound', (select coalesce(json_agg(json_build_object('label', k, 'n', n)), '[]')
    from (select url_path k,count(*) n from ev where url_path like '%/go/%' group by url_path) x),
  'daily', (select coalesce(json_agg(json_build_object('date', to_char(d.day, 'YYYY-MM-DD'), 'pv', coalesce(x.pv, 0), 'visits', coalesce(x.v, 0)) order by d.day), '[]')
            from generate_series((select start_day from b), (select start_day from b) + (:'days')::int - 1, interval '1 day') as d(day)
            left join (select day, count(*) pv, count(distinct visit_id) v from ev group by day) x on x.day = d.day::date),
  'visits', (select count(distinct visit_id) from ev),
  'paths', (select coalesce(json_agg(json_build_object('label', k, 'n', n) order by n desc, k), '[]')
            from (select url_path k, count(*) n from ev group by 1 order by 2 desc, 1 limit ${PATH_LIMIT}) p),
  'referers', (select coalesce(json_agg(json_build_object('label', k, 'n', n) order by n desc, k), '[]')
            from (select coalesce(nullif(referrer_domain, ''), '') k, count(*) n from ev
                  where coalesce(referrer_domain, '') not like '%promptso.top'
                  group by 1 order by 2 desc, 1 limit ${TOP_LIMIT}) r),
  'countries', (select coalesce(json_agg(json_build_object('label', k, 'n', n) order by n desc, k), '[]')
            from (select coalesce(s.country, '') k, count(*) n from ev join session s on s.session_id = ev.session_id
                  group by 1 order by 2 desc, 1 limit ${TOP_LIMIT}) c)
);
`;

const RankRowSchema = z.object({ label: z.string().nullable(), n: z.number() });
const OutputSchema = z.object({
  daily: z.array(z.object({ date: z.string(), pv: z.number(), visits: z.number() })),
  visits: z.number(),
  paths: z.array(RankRowSchema),
  events: z.array(RankRowSchema).optional(),
  outbound: z.array(RankRowSchema).optional(),
  referers: z.array(RankRowSchema),
  countries: z.array(RankRowSchema),
});
type RankRow = z.infer<typeof RankRowSchema>;

const REGION_NAMES = new Intl.DisplayNames(["zh-CN"], { type: "region" });

function countryName(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(trimmed)) return "（未知）";
  try {
    return REGION_NAMES.of(trimmed) ?? trimmed;
  } catch {
    return trimmed;
  }
}

function rank(rows: readonly RankRow[], emptyLabel: string): readonly RankItem[] {
  return rows.map((r) => ({ label: r.label?.trim() || emptyLabel, count: r.n }));
}

function pathStats(rows: readonly RankRow[]): Pick<TrafficReport, "wechatVisits" | "outbound"> {
  const path = (r: RankRow) => r.label ?? "";
  const wechatVisits = rows.filter((r) => WECHAT_PATH.test(path(r))).reduce((n, r) => n + r.n, 0);
  const clicks = new Map<string, number>();
  for (const r of rows) {
    const key = GO_PATH.exec(path(r))?.[1];
    if (key) clicks.set(key, (clicks.get(key) ?? 0) + r.n);
  }
  const outbound = [...clicks.entries()]
    .map(([label, count]) => ({ label, count }))
    .toSorted((a, b) => b.count - a.count);
  return { wechatVisits, outbound };
}

/** 解析查询输出（psql 打印的一行 JSON） */
function parseEvents(events: RankRow[]) {
  const groups = new Map<string, Funnel>();
  for (const e of events) {
    const [, kind, source, key] =
      /^offer:(view|click):([a-z]+):([\w.-]+)$/.exec(e.label ?? "") ?? [];
    if (!source || !key) continue;
    const id = source + ":" + key;
    const row = groups.get(id) ?? { key, source, clicks: 0, views: 0 };
    row[kind === "view" ? "views" : "clicks"] += e.n;
    groups.set(id, row);
  }
  return [...groups.values()].sort((a, b) => b.clicks - a.clicks || b.views - a.views);
}
export function parseUmamiOutput(stdout: string): TrafficReport {
  let json: unknown;
  try {
    json = JSON.parse(stdout.trim());
  } catch {
    throw new Error("Umami 查询没有返回 JSON，检查 UMAMI_DIR 和数据库容器是否正常");
  }
  const parsed = OutputSchema.safeParse(json);
  if (!parsed.success) throw new Error("Umami 查询返回的格式和预期不一致");
  const out = parsed.data;
  const daily = out.daily.map((d) => ({ date: d.date, pageViews: d.pv, visits: d.visits }));
  return {
    daily,
    totals: { pageViews: daily.reduce((n, d) => n + d.pageViews, 0), visits: out.visits },
    topPaths: rank(out.paths, "（未知）").slice(0, TOP_LIMIT),
    topReferers: rank(out.referers, "直接访问"),
    topCountries: out.countries.map((r) => ({ label: countryName(r.label ?? ""), count: r.n })),
    ...pathStats(out.paths),
    ...(out.outbound ? { outbound: pathStats(out.outbound).outbound } : {}),
    ...(out.events ? { funnel: parseEvents(out.events) } : {}),
  };
}

/** 执行 ssh，把 input 写进标准输入，返回标准输出；非 0 退出时抛错 */
export type QueryRunner = (args: readonly string[], input: string) => Promise<string>;

/** 错误信息只留第一行、截断，避免把大段输出塞进页面 */
function firstLine(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

export const runSsh: QueryRunner = (args, input) =>
  new Promise((resolve, reject) => {
    const child = spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"], timeout: TIMEOUT_MS });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => reject(new Error(`无法运行 ssh：${error.message}`)));
    child.on("close", (code, signal) => {
      if (code === 0) resolve(stdout);
      else if (signal) reject(new Error(`连接服务器超时（${TIMEOUT_MS / 1000} 秒）`));
      else reject(new Error(`ssh 退出码 ${code}：${firstLine(stderr) || "没有错误输出"}`));
    });
    child.stdin.end(input);
  });

export function sshArgs(config: AnalyticsConfig, days: number): readonly string[] {
  const remote =
    `cd ${config.umamiDir} && docker compose exec -T db psql -U umami -d umami -X -q` +
    ` -v site=${config.websiteId} -v days=${days}`;
  return ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", config.sshHost, remote];
}

export interface FetchAnalyticsOptions {
  readonly days: number;
  readonly runQuery?: QueryRunner;
}

export async function fetchUmamiAnalytics(
  config: AnalyticsConfig,
  options: FetchAnalyticsOptions,
): Promise<TrafficReport> {
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 366)
    throw new Error("统计天数应为 1～366 的整数");
  const run = options.runQuery ?? runSsh;
  return parseUmamiOutput(await run(sshArgs(config, options.days), UMAMI_QUERY));
}
