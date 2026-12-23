import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import {
  basesFromEnv,
  createStore,
  DEFAULT_BASES,
  fetchLatest,
  parseLatest,
  type PriceData,
} from "../src/data";
import { money, tokens } from "../src/format";
import {
  costOf,
  findCheapest,
  groupModels,
  resolveModel,
  searchModels,
  squash,
} from "../src/query";
import { createServer } from "../src/server";
import { SERVER_VERSION, USER_AGENT } from "../src/version";
import packageJson from "../package.json";
import serverJson from "../server.json";

const RATE = 7;

interface Spec {
  slug: string;
  name: string;
  platform: string;
  input: number;
  output: number;
  currency?: "USD" | "CNY";
  context?: number;
  stale?: boolean;
  status?: string;
  cacheRead?: number | null;
}

function offering(s: Spec) {
  const [vendor = "x", model = "x"] = s.slug.split("/");
  const usd = (v: number) => (s.currency === "CNY" ? v / RATE : v);
  const cny = (v: number) => (s.currency === "CNY" ? v : v * RATE);
  const cache = s.cacheRead ?? null;
  return {
    id: `${s.platform}:${s.slug}`,
    vendor,
    model,
    modelSlug: s.slug,
    displayName: s.name,
    platform: s.platform,
    source: s.platform,
    currency: s.currency ?? "USD",
    input: s.input,
    output: s.output,
    cacheRead: cache,
    cacheWrite: null,
    tiers: null,
    converted: {
      usd: {
        input: usd(s.input),
        output: usd(s.output),
        cacheRead: cache === null ? null : usd(cache),
        cacheWrite: null,
      },
      cny: {
        input: cny(s.input),
        output: cny(s.output),
        cacheRead: cache === null ? null : cny(cache),
        cacheWrite: null,
      },
    },
    blended: {
      usd: (3 * usd(s.input) + usd(s.output)) / 4,
      cny: (3 * cny(s.input) + cny(s.output)) / 4,
    },
    contextWindow: s.context ?? 128_000,
    maxOutput: 8192,
    isFree: s.input === 0 && s.output === 0,
    stale: s.stale ?? false,
    status: s.status ?? "active",
    change7d: null,
    sourceUrl: `https://example.com/${s.platform}`,
    notes: null,
    fetchedAt: "2026-12-05T00:00:00Z",
    publishedAt: "2026-12-05T00:00:00Z",
  };
}

const SPECS: Spec[] = [
  {
    slug: "openai/gpt-5",
    name: "GPT-5",
    platform: "official",
    input: 1.25,
    output: 10,
    cacheRead: 0.125,
    context: 400_000,
  },
  { slug: "openai/gpt-5", name: "GPT-5", platform: "openrouter", input: 1.25, output: 10 },
  { slug: "openai/gpt-5", name: "GPT-5", platform: "azure", input: 1.1, output: 9 },
  { slug: "openai/gpt-5-mini", name: "GPT-5 mini", platform: "official", input: 0.25, output: 2 },
  {
    slug: "anthropic/claude-sonnet-4.5",
    name: "Claude Sonnet 4.5",
    platform: "official",
    input: 3,
    output: 15,
    context: 1_000_000,
  },
  {
    slug: "deepseek/deepseek-chat",
    name: "DeepSeek-V3",
    platform: "official",
    input: 2,
    output: 8,
    currency: "CNY",
  },
  {
    slug: "deepseek/deepseek-chat",
    name: "DeepSeek-V3",
    platform: "siliconflow",
    input: 0,
    output: 0,
    currency: "CNY",
  },
  {
    slug: "zhipu/glm-old",
    name: "GLM Old",
    platform: "official",
    input: 0.01,
    output: 0.01,
    status: "missing",
  },
  {
    slug: "zhipu/glm-stale",
    name: "GLM Stale",
    platform: "official",
    input: 0.01,
    output: 0.01,
    stale: true,
  },
];

function rawLatest(specs: Spec[] = SPECS) {
  return {
    success: true,
    data: { offerings: specs.map(offering) },
    error: null,
    meta: {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-05T00:04:12Z",
      dataDate: "2026-12-05",
      count: specs.length,
      fxRate: { usdCny: RATE, date: "2026-12-04" },
    },
  };
}

const DATA: PriceData = parseLatest(rawLatest(), "https://example.com/board");
const GROUPS = groupModels(DATA);

describe("数据读取（data.ts）", () => {
  it("解析 latest.json，网站地址补斜杠，汇率可缺省", () => {
    expect(DATA.site).toBe("https://example.com/board/");
    expect(DATA.dataDate).toBe("2026-12-05");
    expect(DATA.usdCny).toBe(RATE);
    const noFx = rawLatest();
    const meta = { ...noFx.meta, fxRate: undefined };
    expect(parseLatest({ ...noFx, meta }, "https://a/").usdCny).toBeNull();
    expect(() => parseLatest({ data: {} }, "https://a/")).toThrow();
  });

  it("主站失败时换下一个地址；全部失败时报出每个地址的原因", async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://down")) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => rawLatest() };
    };
    const data = await fetchLatest(["https://down.example", "https://up.example/x/"], fetchImpl);
    expect(calls).toEqual([
      "https://down.example/api/v1/latest.json",
      "https://up.example/x/api/v1/latest.json",
    ]);
    expect(data.site).toBe("https://up.example/x/");
    await expect(fetchLatest(["https://down.a", "https://down.b"], fetchImpl)).rejects.toThrow(
      /down\.a.*HTTP 503[\s\S]*down\.b/,
    );
  });

  it("请求带专属标识，每个地址都带，服务器日志能认出 MCP 访问", async () => {
    const agents: (string | undefined)[] = [];
    const fetchImpl = async (url: string, init?: { headers?: Record<string, string> }) => {
      agents.push(init?.headers?.["User-Agent"]);
      const ok = !url.startsWith("https://down");
      return { ok, status: ok ? 200 : 503, json: async () => rawLatest() };
    };
    await fetchLatest(["https://down.example", "https://up.example"], fetchImpl);
    expect(agents).toEqual([USER_AGENT, USER_AGENT]);
    expect(USER_AGENT).toBe(`ai-api-price-mcp/${SERVER_VERSION}`);
  });

  it("版本号：代码、package.json、server.json 一致", () => {
    expect(packageJson.version).toBe(SERVER_VERSION);
    expect(serverJson.version).toBe(SERVER_VERSION);
    expect(serverJson.packages.map((p) => p.version)).toEqual([SERVER_VERSION]);
  });

  it("缓存：过期前不重复加载，加载失败时继续用旧数据，没有旧数据时抛错", async () => {
    let t = 0;
    let loads = 0;
    let broken = false;
    const store = createStore(
      async () => {
        loads++;
        if (broken) throw new Error("boom");
        return DATA;
      },
      1000,
      () => t,
    );
    await store.get();
    await store.get();
    expect(loads).toBe(1);
    t = 2000;
    broken = true;
    expect(await store.get()).toBe(DATA);
    expect(loads).toBe(2);
    const empty = createStore(async () => {
      throw new Error("boom");
    });
    await expect(empty.get()).rejects.toThrow("boom");
  });

  it("AIPB_SITE 覆盖默认地址，只收 http(s)", () => {
    expect(basesFromEnv({})).toEqual(DEFAULT_BASES);
    expect(basesFromEnv({ AIPB_SITE: "https://a.com, ftp://b, http://c.local/" })).toEqual([
      "https://a.com",
      "http://c.local/",
    ]);
    expect(basesFromEnv({ AIPB_SITE: "nope" })).toEqual(DEFAULT_BASES);
  });
});

describe("查询（query.ts）", () => {
  it("只看在售且没过期的报价，同模型按价格排序、同价官方在前", () => {
    expect(GROUPS.map((g) => g.slug)).not.toContain("zhipu/glm-old");
    expect(GROUPS.map((g) => g.slug)).not.toContain("zhipu/glm-stale");
    const gpt = GROUPS.find((g) => g.slug === "openai/gpt-5");
    expect(gpt?.offerings.map((o) => o.platform)).toEqual(["azure", "official", "openrouter"]);
    expect(gpt?.contextWindow).toBe(400_000);
  });

  it("模糊查找：忽略大小写、空格和连字符；完整名称优先", () => {
    expect(squash("GPT 5.1-Mini")).toBe("gpt51mini");
    expect(searchModels(GROUPS, "gpt 5", 10).map((g) => g.slug)).toEqual([
      "openai/gpt-5",
      "openai/gpt-5-mini",
    ]);
    expect(searchModels(GROUPS, "claude sonnet", 10)[0]?.slug).toBe("anthropic/claude-sonnet-4.5");
    expect(searchModels(GROUPS, "nothing-like-this", 10)).toEqual([]);
  });

  it("同等匹配时新版本优先；换算误差不影响同价官方优先", () => {
    const data = parseLatest(
      rawLatest([
        {
          slug: "anthropic/claude-opus-4.5",
          name: "Claude Opus 4.5",
          platform: "official",
          input: 5,
          output: 25,
        },
        {
          slug: "anthropic/claude-opus-4.5",
          name: "Claude Opus 4.5",
          platform: "bedrock",
          input: 5,
          output: 25,
        },
        {
          slug: "anthropic/claude-opus-5.5",
          name: "Claude Opus 5.5",
          platform: "official",
          input: 4,
          output: 20,
        },
      ]),
      "https://a/",
    );
    const groups = groupModels(data);
    expect(searchModels(groups, "claude opus", 5)[0]?.slug).toBe("anthropic/claude-opus-5.5");
    const raw = rawLatest([
      { slug: "openai/x", name: "X", platform: "databricks", input: 2, output: 10 },
      { slug: "openai/x", name: "X", platform: "official", input: 2, output: 10 },
    ]);
    const [first] = raw.data.offerings;
    if (first) first.blended = { usd: 3.9999999, cny: 28 };
    expect(groupModels(parseLatest(raw, "https://a/"))[0]?.offerings[0]?.platform).toBe("official");
  });

  it("按 slug、模型 ID、展示名或模糊词定位模型", () => {
    expect(resolveModel(GROUPS, "openai/gpt-5")?.slug).toBe("openai/gpt-5");
    expect(resolveModel(GROUPS, "GPT-5 mini")?.slug).toBe("openai/gpt-5-mini");
    expect(resolveModel(GROUPS, "deepseek v3")?.slug).toBe("deepseek/deepseek-chat");
    expect(resolveModel(GROUPS, "zzz")).toBeNull();
  });

  it("找最便宜：每个模型取最便宜的一家；可按关键词、厂商、上下文过滤；默认不含免费", () => {
    const all = findCheapest(GROUPS, { limit: 10 });
    expect(all.map((r) => r.group.slug)).toEqual([
      "deepseek/deepseek-chat",
      "openai/gpt-5-mini",
      "openai/gpt-5",
      "anthropic/claude-sonnet-4.5",
    ]);
    expect(all[0]?.offering.platform).toBe("official");
    expect(findCheapest(GROUPS, { limit: 10, includeFree: true })[0]?.offering.platform).toBe(
      "siliconflow",
    );
    expect(findCheapest(GROUPS, { limit: 10, vendor: "OpenAI" })).toHaveLength(2);
    expect(
      findCheapest(GROUPS, { limit: 10, minContext: 1_000_000 }).map((r) => r.group.slug),
    ).toEqual(["anthropic/claude-sonnet-4.5"]);
    expect(findCheapest(GROUPS, { limit: 10, query: "mini" })).toHaveLength(1);
    expect(findCheapest(GROUPS, { limit: 1 })).toHaveLength(1);
  });

  it("费用 = tokens / 100 万 × 每百万价格，按币种换算", () => {
    const gpt = GROUPS.find((g) => g.slug === "openai/gpt-5")?.offerings.find(
      (o) => o.platform === "official",
    );
    if (!gpt) throw new Error("fixture");
    expect(costOf(gpt, 2_000_000, 1_000_000, "USD")).toBeCloseTo(2 * 1.25 + 10);
    expect(costOf(gpt, 2_000_000, 1_000_000, "CNY")).toBeCloseTo((2 * 1.25 + 10) * RATE);
  });

  it("金额和 token 数的格式", () => {
    expect(money(null, "USD")).toBe("n/a");
    expect(money(0, "USD")).toBe("free");
    expect(money(0.1234, "USD")).toBe("$0.123");
    expect(money(12.5, "CNY")).toBe("¥12.50");
    expect(money(1234.4, "USD")).toBe("$1,234");
    expect(tokens(null)).toBe("n/a");
    expect(tokens(400_000)).toBe("400K");
    expect(tokens(1_048_576)).toBe("1M");
    expect(tokens(512)).toBe("512");
  });
});

describe("MCP 工具（server.ts，经官方 SDK 客户端调用）", () => {
  async function connect(store = createStore(async () => DATA)) {
    const server = createServer(store);
    const client = new Client({ name: "test", version: "0.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }

  async function call(client: Client, name: string, args: Record<string, unknown>) {
    const res = await client.callTool({ name, arguments: args });
    const content = res.content as { type: string; text: string }[];
    return { text: content.map((c) => c.text).join("\n"), isError: res.isError === true };
  }

  it("列出 5 个只读工具", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      "compare_models",
      "estimate_cost",
      "find_cheapest",
      "get_model_prices",
      "search_models",
    ]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("search_models / get_model_prices：带价格、平台、详情链接和数据日期", async () => {
    const client = await connect();
    const search = await call(client, "search_models", { query: "gpt" });
    expect(search.text).toContain("GPT-5 (openai/gpt-5)");
    expect(search.text).toContain("https://example.com/board/models/openai/gpt-5/");
    expect(search.text).toContain("Data date 2026-12-05");
    const detail = await call(client, "get_model_prices", { model: "gpt-5", currency: "USD" });
    expect(detail.text).toMatch(/1\. azure: input \$1\.10, output \$9\.00/);
    expect(detail.text).toContain("cached input $0.125");
    const cny = await call(client, "get_model_prices", { model: "deepseek-chat", currency: "USD" });
    expect(cny.text).toContain("≈$");
  });

  it("find_cheapest / compare_models / estimate_cost", async () => {
    const client = await connect();
    const cheap = await call(client, "find_cheapest", { vendor: "openai", limit: 5 });
    expect(cheap.text.split("\n")[0]).toContain("GPT-5 mini");
    const cmp = await call(client, "compare_models", {
      models: ["gpt-5", "claude sonnet", "nope-zzz"],
    });
    expect(cmp.text).toContain("Monthly usage: 10M input + 3M output tokens.");
    expect(cmp.text).toContain("monthly cost at cheapest price: $38.00"); // azure: 10×1.1 + 3×9
    expect(cmp.text).toContain('"nope-zzz": not found');
    const est = await call(client, "estimate_cost", {
      model: "openai/gpt-5",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(est.text).toContain("1. azure: $10.10");
  });

  it("找不到模型、过滤后为空、数据加载失败时返回 isError，而不是让请求失败", async () => {
    const client = await connect();
    expect((await call(client, "get_model_prices", { model: "zzz-none" })).isError).toBe(true);
    expect((await call(client, "find_cheapest", { vendor: "nobody" })).isError).toBe(true);
    const broken = await connect(
      createStore(async () => {
        throw new Error("network down");
      }),
    );
    const res = await call(broken, "search_models", { query: "gpt" });
    expect(res.isError).toBe(true);
    expect(res.text).toContain("network down");
  });

  it("参数校验：limit 超出范围被拒绝", async () => {
    const client = await connect();
    const res = await call(client, "search_models", { query: "gpt", limit: 999 });
    expect(res.isError).toBe(true);
  });
});
