/**
 * 本地后台的 MCP 使用情况：统计国内站 nginx 日志里 MCP 服务读取 /api/v1/latest.json 的次数（§3.35、§8.7）。
 * Umami 只统计打开网页的访问，看不到 MCP。0.1.3 起请求带 `ai-api-price-mcp/<版本>`，更早的版本是 Node.js 默认的 `node`。
 * 通过 SSH 在服务器上汇总，只传回次数、来源数和版本，不传回 IP，也不写任何文件。
 */
import { runSsh, type QueryRunner, type RankItem } from "./analytics";

const LOG_DIR = "/var/log/nginx";
const FORMAT_ERROR = "MCP 统计返回的格式和预期不一致";
const COUNT = /^\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface McpDay {
  readonly date: string;
  /** 带专属标识的请求 */
  readonly tagged: number;
  /** 标识为 node 的请求：可能是 0.1.2 及更早的版本，也可能是别人的程序 */
  readonly legacy: number;
}

export interface McpUsage {
  /** 日志覆盖的每一天，按日期升序，没有请求的日子为 0 */
  readonly daily: readonly McpDay[];
  readonly totals: { readonly tagged: number; readonly legacy: number };
  /** 不同 IP 的个数 */
  readonly sources: { readonly tagged: number; readonly legacy: number };
  readonly versions: readonly RankItem[];
}

/** 只用 POSIX awk 的写法（测试在 macOS 上也会真实执行）；版本号只认 x.y.z，防止把伪造的标识原样带回 */
const AWK = String.raw`
BEGIN { FS = "\"" }
{
  split($1, head, " ")
  split(substr(head[4], 2, 11), dmy, "/")
  month = (index("JanFebMarAprMayJunJulAugSepOctNovDec", dmy[2]) + 2) / 3
  if (length(dmy[2]) != 3 || month !~ /^[0-9]+$/) next
  day = sprintf("%04d-%02d-%02d", dmy[3], month, dmy[1])
  days[day] = 1
  split($3, status, " ")
  if ($2 !~ /^GET \/api\/v1\/latest\.json[? ]/ || status[1] != 200) next
  if ($6 ~ /^ai-api-price-mcp\//) {
    tagged[day]++
    if (!(head[1] in taggedIp)) { taggedIp[head[1]] = 1; taggedSources++ }
    version = substr($6, 18)
    if (version !~ /^[0-9]+\.[0-9]+\.[0-9]+$/) version = "other"
    versions[version]++
  } else if ($6 == "node") {
    legacy[day]++
    if (!(head[1] in legacyIp)) { legacyIp[head[1]] = 1; legacySources++ }
  }
}
END {
  for (d in days) printf "day\t%s\t%d\t%d\n", d, tagged[d], legacy[d]
  for (v in versions) printf "version\t%s\t%d\n", v, versions[v]
  printf "sources\t%d\t%d\n", taggedSources, legacySources
}`;

/** logDir 只在测试时替换 */
export function mcpUsageScript(logDir: string = LOG_DIR): string {
  return `[ -r '${logDir}/access.log' ] || { echo '读不到 nginx 日志 ${logDir}/access.log' >&2; exit 1; }
gzip -cdf '${logDir}'/access.log* | LC_ALL=C awk '${AWK}'
`;
}

export function parseMcpUsage(stdout: string): McpUsage {
  const rows = stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.split("\t"));
  const count = (value: string | undefined): number => {
    if (value === undefined || !COUNT.test(value)) throw new Error(FORMAT_ERROR);
    return Number(value);
  };
  const of = (kind: string) => rows.filter((r) => r[0] === kind);
  const sources = of("sources")[0];
  // sources 是脚本最后打印的一行，没有它说明输出不完整
  if (!sources) throw new Error(FORMAT_ERROR);
  const daily = of("day")
    .map(([, date = "", tagged, legacy]) => {
      if (!DATE.test(date)) throw new Error(FORMAT_ERROR);
      return { date, tagged: count(tagged), legacy: count(legacy) };
    })
    .toSorted((a, b) => a.date.localeCompare(b.date));
  const versions = of("version")
    .map(([, label = "", n]) => ({ label: label === "other" ? "其他" : label, count: count(n) }))
    .toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return {
    daily,
    totals: {
      tagged: daily.reduce((n, d) => n + d.tagged, 0),
      legacy: daily.reduce((n, d) => n + d.legacy, 0),
    },
    sources: { tagged: count(sources[1]), legacy: count(sources[2]) },
    versions,
  };
}

/** sshHost 要先经过 parseAnalyticsEnv 校验 */
export async function fetchMcpUsage(
  sshHost: string,
  runQuery: QueryRunner = runSsh,
): Promise<McpUsage> {
  const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", sshHost, "sh -s"];
  return parseMcpUsage(await runQuery(args, mcpUsageScript()));
}
