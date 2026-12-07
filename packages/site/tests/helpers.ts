import { join } from "node:path";
import type { Offering } from "@aipb/shared";
import { fileURLToPath } from "node:url";
import { loadSiteData, type SiteData } from "../src/lib/load-data";
import { buildSiteModel, type SiteModel } from "../src/lib/site-model";

export const SITE_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
export const REPO_ROOT = join(SITE_ROOT, "..", "..");
export const FIXTURE_DIR = join(SITE_ROOT, "tests", "fixtures", "data");
export const PROVIDERS_FILE = join(REPO_ROOT, "config", "providers.yaml");
export const NOW = "2026-10-18T00:04:12Z";

let cachedData: SiteData | null = null;

export function fixtureData(): SiteData {
  cachedData ??= loadSiteData({ dataDir: FIXTURE_DIR, providersFile: PROVIDERS_FILE });
  return cachedData;
}

export function fixtureModel(): SiteModel {
  return buildSiteModel(fixtureData(), NOW);
}

/** 在夹具上追加几条报价（以 openrouter:moonshot/kimi-k2 为模板） */
export function withOfferings(extra: readonly Partial<Offering>[]) {
  const data = fixtureData();
  const latest = data.latest;
  if (!latest) throw new Error("fixture");
  const base = latest.offerings.find((o) => o.id === "openrouter:moonshot/kimi-k2");
  if (!base) throw new Error("fixture");
  const added = extra.map((e) => {
    const vendor = e.vendor ?? "openai";
    const name = e.model ?? "x";
    const platform = e.platform ?? "official";
    return {
      ...base,
      vendor,
      model: name,
      modelSlug: `${vendor}/${name}`,
      displayName: name,
      platform,
      id: `${platform}:${vendor}/${name}`,
      ...e,
    } as Offering;
  });
  return buildSiteModel(
    { ...data, latest: { ...latest, offerings: [...latest.offerings, ...added] } },
    NOW,
  );
}
