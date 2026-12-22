/**
 * 同版本匹配（DEV §3.17）：国内官方报价 → 另一个平台上同一版本的报价。
 * 有的官方模型名不带版本号，换版本时只改展示名（DeepSeek：`deepseek-v4-pro` 现在是 DeepSeek-V4-Pro-0813），
 * 而 OpenRouter 每个版本一个 ID（`deepseek-v4-pro` 是 0423），只按 slug 匹配会拿不同版本比价。
 */
import { canonicalModelId, makeOfferingId, normalizeModelId } from "@aipb/shared";
import type { PublicOffering } from "./derive";
import type { SiteModel } from "./site-model";

/** 末尾的日期版本：-0813、-260615、-20260813、-2026-08-13 */
const VERSION_SUFFIX = /-(\d{4}-\d{2}-\d{2}|\d{8}|\d{6}|\d{4})$/;
const compact = (s: string): string => s.replaceAll("-", "");

/** 展示名写了版本、但模型 ID 里没有时，返回展示名对应的完整型号；否则返回 null */
export function versionedModel(o: Pick<PublicOffering, "displayName" | "model">): string | null {
  const name = canonicalModelId(normalizeModelId(o.displayName));
  const version = VERSION_SUFFIX.exec(name)?.[1];
  if (version === undefined || compact(o.model).includes(compact(version))) return null;
  return name;
}

/** 找不到同版本、或对方标了另一个版本而无法确认时返回 null */
export function sameVersionOffering(
  model: SiteModel,
  domestic: PublicOffering,
  platform: string,
): PublicOffering | null {
  const target = versionedModel(domestic) ?? domestic.model;
  const other = model.offeringsById.get(makeOfferingId(platform, domestic.vendor, target));
  if (!other) return null;
  const otherVersion = versionedModel(other);
  return otherVersion === null || otherVersion === target ? other : null;
}
