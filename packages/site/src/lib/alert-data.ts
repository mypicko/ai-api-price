/**
 * 构建时生成价格提醒用的 data/prices.json（DEV §3.37）：slug → [展示名, 最低混合价 USD]。
 * 口径与场景榜单相同（cheapestPaid：在售、未过期、不含免费和异常低价）；只有免费价或没有在售价的模型不收。
 * 价格保留 6 位有效数字，减小体积。
 */
import type { AlertPrices } from "./alerts";
import { cheapestPaid, live } from "./scenarios";
import type { SiteModel } from "./site-model";

export function alertPrices(model: SiteModel): AlertPrices {
  return Object.fromEntries(
    model.models.flatMap((info) => {
      if (info.status === "removed") return [];
      const best = cheapestPaid(info.offerings.filter(live));
      const price = best?.blended?.usd;
      return price ? [[info.slug, [info.displayName, Number(price.toPrecision(6))] as const]] : [];
    }),
  );
}

export function alertPricesResponse(model: SiteModel): Response {
  return new Response(JSON.stringify(alertPrices(model)), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
