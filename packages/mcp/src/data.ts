/**
 * 读取价格榜开放接口 /api/v1/latest.json（API 文档 §2.1），校验后留在内存里。
 * 数据每天更新一次，默认缓存 1 小时；主站读不到时换下一个地址（海外镜像）。
 */
import { z } from "zod";
import { USER_AGENT } from "./version.js";

export const DEFAULT_BASES: readonly string[] = [
  "https://promptso.top/",
  "https://mypicko.github.io/ai-api-price/",
];

const CACHE_TTL_MS = 3_600_000;
const FETCH_TIMEOUT_MS = 15_000;

const PriceSetSchema = z.object({
  input: z.number().nullable(),
  output: z.number().nullable(),
  cacheRead: z.number().nullable(),
});

const OfferingSchema = z.object({
  id: z.string(),
  vendor: z.string(),
  model: z.string(),
  modelSlug: z.string(),
  displayName: z.string(),
  platform: z.string(),
  currency: z.enum(["USD", "CNY"]),
  converted: z.object({ usd: PriceSetSchema, cny: PriceSetSchema }),
  blended: z.object({ usd: z.number(), cny: z.number() }).nullable(),
  contextWindow: z.number().nullable(),
  maxOutput: z.number().nullable(),
  isFree: z.boolean(),
  stale: z.boolean(),
  status: z.string(),
  sourceUrl: z.string(),
});

const LatestSchema = z.object({
  data: z.object({ offerings: z.array(OfferingSchema) }),
  meta: z.object({
    dataDate: z.string(),
    generatedAt: z.string(),
    fxRate: z.object({ usdCny: z.number() }).optional(),
  }),
});

export type Offering = z.infer<typeof OfferingSchema>;

export interface PriceData {
  readonly offerings: readonly Offering[];
  readonly dataDate: string;
  readonly generatedAt: string;
  readonly usdCny: number | null;
  /** 网站根地址（以 / 结尾），用来拼模型详情页链接 */
  readonly site: string;
}

export function normalizeSite(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

export function parseLatest(json: unknown, site: string): PriceData {
  const parsed = LatestSchema.parse(json);
  return {
    offerings: parsed.data.offerings,
    dataDate: parsed.meta.dataDate,
    generatedAt: parsed.meta.generatedAt,
    usdCny: parsed.meta.fxRate?.usdCny ?? null,
    site: normalizeSite(site),
  };
}

type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

/** 依次尝试每个网站地址，返回第一个成功的；全部失败时抛出带每个地址原因的错误 */
export async function fetchLatest(
  bases: readonly string[],
  fetchImpl: FetchLike = fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<PriceData> {
  const errors: string[] = [];
  for (const raw of bases) {
    const site = normalizeSite(raw);
    const url = `${site}api/v1/latest.json`;
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": USER_AGENT },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseLatest(await res.json(), site);
    } catch (error) {
      errors.push(`${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`读取价格数据失败 / failed to load price data:\n${errors.join("\n")}`);
}

export interface PriceStore {
  get(): Promise<PriceData>;
}

/** 带过期时间的内存缓存；加载失败时如果有旧数据就继续用旧数据 */
export function createStore(
  load: () => Promise<PriceData>,
  ttlMs = CACHE_TTL_MS,
  now: () => number = Date.now,
): PriceStore {
  let cached: { data: PriceData; at: number } | null = null;
  return {
    async get() {
      if (cached && now() - cached.at < ttlMs) return cached.data;
      try {
        const data = await load();
        cached = { data, at: now() };
        return data;
      } catch (error) {
        if (cached) return cached.data;
        throw error;
      }
    },
  };
}

/** 环境变量 AIPB_SITE（逗号分隔）覆盖默认地址，方便自建镜像 */
export function basesFromEnv(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  const list = (env["AIPB_SITE"] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//.test(s));
  return list.length > 0 ? list : DEFAULT_BASES;
}
