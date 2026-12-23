import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchMcpUsage, mcpUsageScript, parseMcpUsage } from "../../src/admin/mcp-usage";

const line = (ip: string, day: string, request: string, status: number, ua: string) =>
  `${ip} - - [${day}:10:00:00 +0800] "${request}" ${status} 100 "-" "${ua}"`;
const LATEST = "GET /api/v1/latest.json HTTP/1.1";
const TAG = "ai-api-price-mcp/0.1.3";

const TODAY_LOG = [
  line("1.1.1.1", "23/Dec/2026", LATEST, 200, TAG),
  line("1.1.1.1", "23/Dec/2026", LATEST, 200, TAG),
  line("2.2.2.2", "23/Dec/2026", LATEST, 200, "ai-api-price-mcp/0.2.0"),
  line("3.3.3.3", "23/Dec/2026", LATEST, 200, "node"),
  // 以下都不算：失败的请求、别的文件、浏览器、爬虫
  line("4.4.4.4", "23/Dec/2026", LATEST, 503, TAG),
  line("4.4.4.4", "23/Dec/2026", "GET /api/v1/status.json HTTP/1.1", 200, "node"),
  line("4.4.4.4", "23/Dec/2026", LATEST, 200, "Mozilla/5.0"),
  line("4.4.4.4", "23/Dec/2026", LATEST, 200, "Mozilla/5.0 (compatible; xbot/1.0)"),
  // 伪造的标识不原样带回
  line("5.5.5.5", "23/Dec/2026", LATEST, 200, "ai-api-price-mcp/<script>"),
].join("\n");
const OLD_LOG = [
  line("1.1.1.1", "21/Dec/2026", LATEST, 200, TAG),
  line("9.9.9.9", "22/Dec/2026", "GET / HTTP/1.1", 200, "Mozilla/5.0"),
].join("\n");

describe("MCP 使用情况（nginx 日志）", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aipb-mcp-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const runScript = (logDir: string) =>
    new Promise<string>((resolve, reject) => {
      const child = execFile("sh", ["-s"], (error, stdout, stderr) =>
        error ? reject(new Error(stderr)) : resolve(stdout),
      );
      child.stdin?.end(mcpUsageScript(logDir));
    });

  it("真实执行统计脚本：合并压缩的旧日志，按天和版本汇总，没有请求的日子补 0，不带出 IP", async () => {
    await writeFile(path.join(dir, "access.log"), `${TODAY_LOG}\n`);
    await writeFile(path.join(dir, "access.log.2.gz"), gzipSync(`${OLD_LOG}\n`));
    const stdout = await runScript(dir);
    expect(stdout).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    expect(stdout).not.toContain("script");
    expect(parseMcpUsage(stdout)).toEqual({
      daily: [
        { date: "2026-12-21", tagged: 1, legacy: 0 },
        { date: "2026-12-22", tagged: 0, legacy: 0 },
        { date: "2026-12-23", tagged: 4, legacy: 1 },
      ],
      totals: { tagged: 5, legacy: 1 },
      sources: { tagged: 3, legacy: 1 },
      versions: [
        { label: "0.1.3", count: 3 },
        { label: "0.2.0", count: 1 },
        { label: "其他", count: 1 },
      ],
    });
  });

  it("日志是空的也能统计；读不到日志时报错", async () => {
    await writeFile(path.join(dir, "access.log"), "");
    expect(parseMcpUsage(await runScript(dir)).totals).toEqual({ tagged: 0, legacy: 0 });
    await expect(runScript(path.join(dir, "missing"))).rejects.toThrow("读不到 nginx 日志");
  });

  it("parseMcpUsage：输出不完整或格式不对时报错，不当成 0", () => {
    expect(() => parseMcpUsage("")).toThrow("格式和预期不一致");
    expect(() => parseMcpUsage("day\t2026-12-23\tx\t0\nsources\t0\t0\n")).toThrow(
      "格式和预期不一致",
    );
  });

  it("fetchMcpUsage：脚本走标准输入，ssh 不弹密码", async () => {
    const calls: { args: readonly string[]; input: string }[] = [];
    const usage = await fetchMcpUsage("learn-server", async (args, input) => {
      calls.push({ args, input });
      return "sources\t0\t0\n";
    });
    expect(usage.daily).toEqual([]);
    expect(calls[0]?.args).toEqual([
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
      "learn-server",
      "sh -s",
    ]);
    expect(calls[0]?.input).toContain("/var/log/nginx");
  });
});
