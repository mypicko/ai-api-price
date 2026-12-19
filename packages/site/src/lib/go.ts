/**
 * 站外跳转页 /go/<key>/：用户点「官网」先到站内跳转页，1 秒后去目标网站。
 * 把一次点击记成一次 /go/<key>/ 页面访问（最初用的 Cloudflare Web Analytics 没有自定义事件；现在的自建 Umami 同样按页面统计，DEV §3.26）。
 * - 官方报价（official / official-cn）按厂商：v-<vendor>，跳到厂商定价页，没有就跳官网
 * - 第三方平台按平台：p-<platform>，跳到平台定价页，没有就跳官网
 * - 编程套餐按提供方：s-<provider>，只在配置了推广链接时生成（没配置的套餐直接链到官方页面）
 * - config/affiliates.yaml 里配置了推广链接的，改跳推广链接（DEV §3.36），页面上标「推广」、链接加 rel="sponsored"。
 *   推广只改跳转地址，不影响任何排序和价格。
 */
import type { Affiliate } from "@aipb/shared";
import type { SiteModel } from "./site-model";
import { joinBase } from "./url";

export interface GoTarget {
  readonly key: string;
  readonly url: string;
  readonly nameZh: string;
  readonly nameEn: string;
  /** 是否是推广链接 */
  readonly sponsored: boolean;
  /** 推广计划名称（sponsored 时有） */
  readonly program: string | null;
}

interface OfferingRef {
  readonly platform: string;
  readonly vendor: string;
}

interface BaseTarget {
  readonly key: string;
  readonly url: string;
  readonly nameZh: string;
  readonly nameEn: string;
  /** 官网和定价页的地址，用来校验推广链接的域名 */
  readonly homes: readonly string[];
}

export class AffiliateConfigError extends Error {
  override readonly name = "AffiliateConfigError";
}

const isOfficial = (platform: string): boolean => platform.startsWith("official");

/** 两段式后缀（com.cn、co.uk…）取最后三段，其余取最后两段 */
const SECOND_LEVEL = /^(com|net|org|gov|edu|co|ac)\.[a-z]{2}$/;

export function baseDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const lastTwo = labels.slice(-2).join(".");
  return SECOND_LEVEL.test(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function goKey(o: OfferingRef): string {
  return isOfficial(o.platform) ? `v-${o.vendor}` : `p-${o.platform}`;
}

export const planGoKey = (providerId: string): string => `s-${providerId}`;

function planTargets(model: SiteModel): readonly BaseTarget[] {
  const configured = new Set(model.data.affiliates.map((a) => a.key));
  return model.data.plans
    .filter((file) => configured.has(planGoKey(file.provider.id)))
    .map((file) => ({
      key: planGoKey(file.provider.id),
      url: file.sourceUrl,
      nameZh: file.provider.nameZh,
      nameEn: file.provider.nameEn,
      homes: [file.sourceUrl],
    }));
}

function baseTargets(model: SiteModel): readonly BaseTarget[] {
  const vendors = [...model.vendors.values()].map((v) => ({
    key: `v-${v.id}`,
    url: v.pricingUrl ?? v.website,
    nameZh: v.nameZh,
    nameEn: v.nameEn,
    homes: [v.website, v.pricingUrl].filter((u): u is string => typeof u === "string"),
  }));
  const platforms = [...model.platforms.values()]
    .filter((p) => !isOfficial(p.id) && p.category !== "official")
    .flatMap((p) => {
      const url = p.pricingUrl ?? p.website;
      const homes = [p.website, p.pricingUrl].filter((u): u is string => typeof u === "string");
      return url ? [{ key: `p-${p.id}`, url, nameZh: p.nameZh, nameEn: p.nameEn, homes }] : [];
    });
  return [...vendors, ...platforms, ...planTargets(model)];
}

/** 推广链接的域名要和官网同一个主域名，或在 hosts 里显式允许；不满足就让构建失败，防止配错把用户带到别的网站 */
export function checkAffiliate(target: BaseTarget, affiliate: Affiliate): void {
  const host = hostOf(affiliate.url);
  if (!host) throw new AffiliateConfigError(`${affiliate.key}：推广链接不是合法网址`);
  const allowed = new Set([
    ...target.homes.flatMap((u) => {
      const h = hostOf(u);
      return h ? [baseDomain(h)] : [];
    }),
  ]);
  const explicit = new Set(affiliate.hosts ?? []);
  if (!allowed.has(baseDomain(host)) && !explicit.has(host))
    throw new AffiliateConfigError(
      `${affiliate.key}：推广链接域名 ${host} 与官网（${[...allowed].join("、")}）不一致；` +
        "如果确实要走跟踪域名，请在 hosts 里列出它",
    );
}

const cache = new WeakMap<SiteModel, readonly GoTarget[]>();

export function goTargets(model: SiteModel): readonly GoTarget[] {
  const cached = cache.get(model);
  if (cached) return cached;
  const bases = baseTargets(model);
  const byKey = new Map(model.data.affiliates.map((a) => [a.key, a] as const));
  if (byKey.size !== model.data.affiliates.length)
    throw new AffiliateConfigError("config/affiliates.yaml 里有重复的 key");
  for (const key of byKey.keys())
    if (!bases.some((b) => b.key === key))
      throw new AffiliateConfigError(`${key}：没有这个厂商 / 平台 / 套餐提供方（或它没有官网地址）`);
  const targets = bases.map((base): GoTarget => {
    const { key, url, nameZh, nameEn } = base;
    const affiliate = byKey.get(key);
    if (!affiliate) return { key, url, nameZh, nameEn, sponsored: false, program: null };
    checkAffiliate(base, affiliate);
    return { key, url: affiliate.url, nameZh, nameEn, sponsored: true, program: affiliate.program };
  });
  cache.set(model, targets);
  return targets;
}

export function goTarget(model: SiteModel, o: OfferingRef): GoTarget | null {
  const key = goKey(o);
  return goTargets(model).find((t) => t.key === key) ?? null;
}

/** 有跳转目标时返回站内路径（含 base），否则 null（页面上就不显示「官网」链接） */
export function goHref(model: SiteModel, base: string, o: OfferingRef): string | null {
  const target = goTarget(model, o);
  return target ? joinBase(base, `go/${target.key}/`) : null;
}

/** 套餐提供方的推广跳转路径；没配置推广链接时为 null */
export function planGoHref(model: SiteModel, base: string, providerId: string): string | null {
  const key = planGoKey(providerId);
  return goTargets(model).some((t) => t.key === key) ? joinBase(base, `go/${key}/`) : null;
}

/** 站外链接的 rel：推广链接加 sponsored（搜索引擎要求标注） */
export function goRel(target: GoTarget | null): string {
  return target?.sponsored ? "noopener nofollow sponsored" : "noopener nofollow";
}

/**
 * 是否在每页顶部显示佣金披露（联盟计划要求，DEV §3.36）：只要配置了推广链接就显示。
 * 推广链接出现在模型页、对比页等很多页面，统一放在全站布局里。
 */
export function showAffiliateNotice(model: SiteModel): boolean {
  return model.data.affiliates.length > 0;
}
