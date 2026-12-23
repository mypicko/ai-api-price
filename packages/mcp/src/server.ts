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
import { SERVER_VERSION } from "./version.js";

export const SERVER_NAME = "ai-api-price";

const MAX_LIMIT = 50;
const MAX_TOKENS = 1e12;

const currency = z
  .enum(["USD", "CNY"])
  .default("USD")
  .describe(
    "Currency for prices. CNY values for USD-priced models are converted at the daily rate.",
  );
const limit = (def: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(def)
    .describe(`Maximum number of results to return (1–${MAX_LIMIT}, default ${def})`);
const modelRef = z
  .string()
  .min(1)
  .max(200)
  .describe(
    "Model slug from search_models (e.g. 'openai/gpt-5', 'deepseek/deepseek-v3.2'), or a model name; a name is matched exactly first, then fuzzily",
  );
const tokenCount = (what: string) =>
  z.number().min(0).max(MAX_TOKENS).describe(`${what} (e.g. 1000000 for 1M)`);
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
        "Find AI models by name with fuzzy matching (e.g. 'claude sonnet', 'qwen max', 'gpt 5'), newest and best-matching first. Returns one line per model: display name, slug, context window, number of platforms selling it and its cheapest price per 1M tokens. Use this first when you only know part of a model's name, then pass the slug to get_model_prices, estimate_cost or compare_models. To rank models by price instead of by name, use find_cheapest.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(100)
          .describe("Model name or part of it, e.g. 'claude sonnet', 'qwen max', 'gpt 5'"),
        limit: limit(10),
        currency,
      },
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
        "List every current price of one model across official APIs, aggregators (OpenRouter, SiliconFlow…), clouds (Azure, Bedrock, Vertex) and inference providers, cheapest first. Each line shows the platform, input and output price per 1M tokens (plus cached-input price where available) and the source page; the reply also gives context window, max output and the data date. Use it to answer 'how much does X cost' or 'where is X cheapest'. For the cost of a specific token volume use estimate_cost; for several models at once use compare_models.",
      inputSchema: { model: modelRef, currency },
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
        "Rank models from cheapest to most expensive, taking each model's cheapest platform. Price is the blended price per 1M tokens, weighting input to output 3:1. All filters are optional and combine with AND. Each line shows the model, slug, the platform with the lowest price, its input/output price and context window. Use it for questions like 'cheapest model with a 1M context window' or 'cheapest DeepSeek model'. To look up a model by name use search_models; for one model's full price list use get_model_prices.",
      inputSchema: {
        query: z
          .string()
          .max(100)
          .optional()
          .describe("Only models whose name matches these keywords, e.g. 'coder' or 'flash'"),
        vendor: z
          .string()
          .max(50)
          .optional()
          .describe(
            "Only models made by this vendor, given as its lowercase id: openai, anthropic, google, x-ai, mistral, meta, deepseek, alibaba, zhipu, moonshot, minimax, bytedance…",
          ),
        minContext: z
          .number()
          .int()
          .min(0)
          .max(100_000_000)
          .optional()
          .describe("Minimum context window in tokens"),
        includeFree: z
          .boolean()
          .default(false)
          .describe("Also count free (often rate-limited) offerings; default false"),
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
        "Compare 2–6 models side by side. For each model it shows the cheapest platform and price, the official vendor price, context window, max output, number of platforms, and the monthly cost at the cheapest price for the given usage (default 10M input + 3M output tokens a month). Models that cannot be found are reported as 'not found' instead of failing the whole call. Use it to choose between specific models; for one model on every platform use estimate_cost or get_model_prices.",
      inputSchema: {
        models: z
          .array(modelRef)
          .min(2)
          .max(6)
          .describe(
            "2–6 model slugs or names, e.g. ['openai/gpt-5', 'anthropic/claude-sonnet-5.5']",
          ),
        monthlyInputTokens: tokenCount("Input tokens per month").default(10_000_000),
        monthlyOutputTokens: tokenCount("Output tokens per month").default(3_000_000),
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
        "Calculate what a given number of input and output tokens costs with one model on every platform that sells it, cheapest first, as a table of platform and total cost. Use it for questions like 'what does 50M input and 10M output tokens of DeepSeek cost'. To compare the cost of several different models use compare_models.",
      inputSchema: {
        model: modelRef,
        inputTokens: tokenCount("Number of input tokens"),
        outputTokens: tokenCount("Number of output tokens"),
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
