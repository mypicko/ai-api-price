/**
 * 按版本归页（DEV §3.39）：官方报价 → 应当显示在哪个模型页。
 * 有的官方模型名是滚动别名，版本只写在展示名里（DeepSeek 的 `deepseek-v4-pro` 现在是 0813），
 * 其他平台每个版本一个 ID（`deepseek-v4-pro` 是 0423）。只按 modelSlug 分组会把不同版本放进同一张对比表。
 * 只影响网站分组：报价 ID、公开接口里的 modelSlug 和 data/ 都不变。
 */
import { makeModelSlug, type Offering } from "@aipb/shared";
import { versionedModel } from "./same-version";
import { OFFICIAL_PLATFORMS } from "./aggregate";

/** offeringId → 模型页 slug；只包含和 modelSlug 不同的官方报价 */
export type PageSlugs = ReadonlyMap<string, string>;

/**
 * 官方报价的展示名写了 ID 里没有的版本时，满足任一条件就移到带版本的页面：
 * - 其他平台已经有这个版本的页面
 * - 同一个 modelSlug 下，别的在售报价标的是另一个版本（带版本的页面还不存在时会新建）
 */
export function versionPageSlugs(offerings: readonly Offering[]): PageSlugs {
  const bySlug = Map.groupBy(offerings, (o) => o.modelSlug);
  return new Map(
    offerings.flatMap((o) => {
      if (!OFFICIAL_PLATFORMS.has(o.platform)) return [];
      const version = versionedModel(o);
      if (version === null) return [];
      const target = makeModelSlug(o.vendor, version);
      const conflicts = (bySlug.get(o.modelSlug) ?? []).some((other) => {
        const otherVersion = other.status === "removed" ? null : versionedModel(other);
        return otherVersion !== null && otherVersion !== version;
      });
      return bySlug.has(target) || conflicts ? [[o.id, target] as const] : [];
    }),
  );
}
