#!/usr/bin/env node
/**
 * 入口：stdio 方式运行 MCP 服务。
 *   npx -y ai-api-price-mcp
 * 环境变量 AIPB_SITE 可改数据来源网站（逗号分隔，按顺序尝试）。
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { basesFromEnv, createStore, fetchLatest } from "./data.js";
import { createServer } from "./server.js";

const bases = basesFromEnv(process.env);
const server = createServer(createStore(() => fetchLatest(bases)));

server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error("ai-api-price-mcp failed to start:", error);
  process.exit(1);
});
