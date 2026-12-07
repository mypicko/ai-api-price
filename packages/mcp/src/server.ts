/**
 * MCP 工具注册（DEV §3.35）。全部是只读工具，数据来自价格榜开放接口。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PriceStore } from "./data.js";
import { costTable, footer, modelDetail, money, priceLine, summaryLine, tokens } from "./format.js";
import {
  costOf,
  findCheapest,
  groupModels,
  resolveModel,
  searchModels,
  type Currency,
} from "./query.js";

export const SERVER_NAME = "ai-api-price";
export const SERVER_VERSION = "0.1.0";

const MAX_LIMIT = 50;
const MAX_TOKENS = 1e12;

const currency = z
  .enum(["USD", "CNY"])
  .default("USD")
  .describe(
    "Currency for prices. CNY values for USD-priced models are converted at the daily rate.",
  );
const limit = (def: number) =>
  z.number().int().min(1).max(MAX_LIMIT).default(def).describe("Max results");
const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (body: string): Text => ({ content: [{ type: "text", text: body }] });
const fail = (body: string): Text => ({ content: [{ type: "text", text: body }], isError: true });

function notFound(ref: string): Text {
  return fail(
    `No model matches "${ref}". Try search_models with a shorter name (e.g. "gpt", "claude", "deepseek").`,
  );
}

/** 工具里出错时把原因返回给模型（isError），而不是让整个请求失败 */
async function safely(run: () => Promise<Text>): Promise<Text> {
  try {
    return await run();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

export function createServer(store: PriceStore): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const load = async () => {
    const data = await store.get();
    return { data, groups: groupModels(data) };
  };

  server.registerTool(
    "search_models",
    {
      title: "Search AI models",
      description:
        "Find AI models by name (fuzzy, e.g. 'claude sonnet', 'qwen max', 'gpt 5'). Returns each model's slug, context window, platform count and cheapest price. Use the slug with the other tools.",
      inputSchema: { query: z.string().min(1).max(100), limit: limit(10), currency },
      annotations: READ_ONLY,
    },
    ({ query, limit: n, currency: c }) =>
      safely(async () => {
        const { data, groups } = await load();
        const found = searchModels(groups, query, n);
        if (found.length === 0) return notFound(query);
        return text([...found.map((g) => summaryLine(data, g, c)), footer(data)].join("\n"));
      }),
  );

  server.registerTool(
    "get_model_prices",
    {
      title: "Get a model's prices on every platform",
      description:
        "All live prices of one model across official APIs, aggregators (OpenRouter, SiliconFlow…), clouds (Azure, Bedrock, Vertex) and inference providers, cheapest first, with source links.",
      inputSchema: {
        model: z.string().min(1).max(200).describe("Model slug like 'openai/gpt-5' or a name"),
        currency,
      },
      annotations: READ_ONLY,
    },
    ({ model, currency: c }) =>
      safely(async () => {
        const { data, groups } = await load();
        const g = resolveModel(groups, model);
        return g ? text(modelDetail(data, g, c)) : notFound(model);
      }),
  );

  server.registerTool(
    "find_cheapest",
    {
      title: "Find the cheapest models",
      description:
        "Cheapest models (by blended price, 3 input : 1 output) optionally filtered by name keywords, vendor id (openai, anthropic, google, deepseek, alibaba, zhipu, moonshot…) and minimum context window.",
      inputSchema: {
        query: z.string().max(100).optional().describe("Name keywords, e.g. 'coder' or 'flash'"),
        vendor: z.string().max(50).optional(),
        minContext: z
          .number()
          .int()
          .min(0)
          .max(100_000_000)
          .optional()
          .describe("Minimum context window in tokens"),
        includeFree: z.boolean().default(false),
        limit: limit(10),
        currency,
      },
      annotations: READ_ONLY,
    },
    (args) =>
      safely(async () => {
        const { data, groups } = await load();
        const rows = findCheapest(groups, {
          limit: args.limit,
          includeFree: args.includeFree,
          ...(args.query ? { query: args.query } : {}),
          ...(args.vendor ? { vendor: args.vendor } : {}),
          ...(args.minContext ? { minContext: args.minContext } : {}),
        });
        if (rows.length === 0) return fail("No model matches these filters.");
        const lines = rows.map(
          ({ group, offering }, i) =>
            `${i + 1}. ${group.displayName} (${group.slug}) on ${offering.platform}: ${priceLine(offering, args.currency)} · context ${tokens(group.contextWindow)}`,
        );
        return text([...lines, footer(data)].join("\n"));
      }),
  );

  server.registerTool(
    "compare_models",
    {
      title: "Compare models side by side",
      description:
        "Compare 2–6 models: cheapest price and platform, official price, context window, and the monthly cost for a given usage (default 10M input + 3M output tokens).",
      inputSchema: {
        models: z.array(z.string().min(1).max(200)).min(2).max(6),
        monthlyInputTokens: z.number().min(0).max(MAX_TOKENS).default(10_000_000),
        monthlyOutputTokens: z.number().min(0).max(MAX_TOKENS).default(3_000_000),
        currency,
      },
      annotations: READ_ONLY,
    },
    (args) =>
      safely(async () => {
        const { data, groups } = await load();
        const c: Currency = args.currency;
        const lines = args.models.map((ref) => {
          const g = resolveModel(groups, ref);
          if (!g) return `- "${ref}": not found`;
          const best = g.offerings.find((o) => !o.isFree && o.blended !== null);
          const official = g.offerings.find((o) => o.platform.startsWith("official") && !o.isFree);
          const monthly = best
            ? costOf(best, args.monthlyInputTokens, args.monthlyOutputTokens, c)
            : null;
          return [
            `- ${g.displayName} (${g.slug})`,
            `  cheapest: ${best ? `${best.platform}, ${priceLine(best, c)}` : "n/a"}`,
            `  official: ${official ? priceLine(official, c) : "n/a"}`,
            `  context ${tokens(g.contextWindow)}, max output ${tokens(g.maxOutput)}, ${g.offerings.length} platform(s)`,
            `  monthly cost at cheapest price: ${money(monthly, c)}`,
          ].join("\n");
        });
        const usage = `Monthly usage: ${tokens(args.monthlyInputTokens)} input + ${tokens(args.monthlyOutputTokens)} output tokens.`;
        return text([usage, ...lines, footer(data)].join("\n"));
      }),
  );

  server.registerTool(
    "estimate_cost",
    {
      title: "Estimate cost of a workload",
      description:
        "Cost of running one model for a given number of input and output tokens on every platform that sells it, cheapest first.",
      inputSchema: {
        model: z.string().min(1).max(200),
        inputTokens: z.number().min(0).max(MAX_TOKENS),
        outputTokens: z.number().min(0).max(MAX_TOKENS),
        currency,
      },
      annotations: READ_ONLY,
    },
    (args) =>
      safely(async () => {
        const { data, groups } = await load();
        const g = resolveModel(groups, args.model);
        return g
          ? text(costTable(data, g, args.inputTokens, args.outputTokens, args.currency))
          : notFound(args.model);
      }),
  );

  return server;
}
