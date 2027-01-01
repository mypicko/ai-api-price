/**
 * 本地后台服务（`pnpm admin`）：只监听 127.0.0.1，每次请求重新读 data/，只读不写。
 * 访问数据和 MCP 使用情况缓存 10 分钟，地址加 ?refresh=1 强制刷新。
 */
import { loadConversions } from "./conversions";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fetchUmamiAnalytics, parseAnalyticsEnv, runSsh, type QueryRunner } from "./analytics";
import { buildDashboard, loadAdminData, type RemoteData } from "./dashboard";
import { esc } from "./html";
import { fetchMcpUsage } from "./mcp-usage";
import { renderDashboard } from "./render";

export const DEFAULT_ADMIN_PORT = 4400;
export const TRAFFIC_DAYS = 30;
const TRAFFIC_CACHE_MS = 10 * 60 * 1000;

export interface AdminServerOptions {
  readonly rootDir: string;
  readonly dataDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now?: () => Date;
  /** 测试时替换 ssh 查询 */
  readonly runQuery?: QueryRunner;
}

export type AdminHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

async function orError<T>(
  load: () => Promise<T>,
): Promise<T | { readonly kind: "error"; readonly message: string }> {
  try {
    return await load();
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
}

export function createAdminHandler(opts: AdminServerOptions): AdminHandler {
  const now = opts.now ?? (() => new Date());
  let cache: { readonly at: number; readonly data: RemoteData } | null = null;

  async function remoteData(refresh: boolean): Promise<RemoteData> {
    const env = parseAnalyticsEnv(opts.env);
    if (!env.ok) {
      const state =
        "missing" in env
          ? { kind: "unconfigured" as const, missing: env.missing }
          : { kind: "error" as const, message: env.invalid };
      return { traffic: state, mcp: state };
    }
    const at = now().getTime();
    if (!refresh && cache && at - cache.at < TRAFFIC_CACHE_MS) return cache.data;
    const { config } = env;
    const run = opts.runQuery ?? runSsh;
    const [traffic, mcp] = await Promise.all([
      orError(async () => ({
        kind: "ok" as const,
        report: await loadConversions(
          opts.rootDir,
          await fetchUmamiAnalytics(config, { days: TRAFFIC_DAYS, runQuery: run }),
        ),
        days: TRAFFIC_DAYS,
      })),
      orError(async () => ({
        kind: "ok" as const,
        usage: await fetchMcpUsage(config.sshHost, run),
      })),
    ]);
    const data = { traffic, mcp };
    cache = { at, data };
    return data;
  }

  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method !== "GET" || url.pathname !== "/") {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("找不到页面");
      return;
    }
    try {
      const [data, remote] = await Promise.all([
        loadAdminData(opts.rootDir, opts.dataDir, now()),
        remoteData(url.searchParams.has("refresh")),
      ]);
      const html = renderDashboard(buildDashboard(data, remote));
      res
        .writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })
        .end(html);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res
        .writeHead(500, { "content-type": "text/html; charset=utf-8" })
        .end(
          `<!doctype html><meta charset="utf-8"><h1>读取数据失败</h1><pre>${esc(message)}</pre>`,
        );
    }
  };
}

export interface RunningAdminServer {
  readonly url: string;
  close(): Promise<void>;
}

/** port 传 0 时由系统分配（测试用） */
export async function startAdminServer(
  opts: AdminServerOptions,
  port: number,
): Promise<RunningAdminServer> {
  const handler = createAdminHandler(opts);
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${actual}/`,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}
