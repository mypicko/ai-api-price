/**
 * 公众号日报末尾的省钱建议（标题「顺便说一句」）：按日期轮换三个场景，各推荐当天最便宜的一个官方模型。
 * - 国内大模型：国内站官方价最便宜的通用模型（同周报排行，wechat-ranking.ts）
 * - 编程：名字含 coder / codex / codestral / devstral / -code 的官方模型，按混合价（人民币）最低
 * - 生成图片：官方按张计价的图像模型，默认档生成价最低
 * 当天轮到的场景没有数据时依次换下一个；都没有时不写这一块。
 */
import type { Offering } from "@aipb/shared";
import { escapeHtml } from "./format";
import { cheapestCn } from "./wechat-ranking";
import {
  type ArticleContext,
  blendedCny,
  COLOR,
  mediaMoney,
  money,
  OFFICIAL_PLATFORMS,
} from "./wechat-ui";

const DAY_MS = 86_400_000;
const CODING = /coder|codex|codestral|devstral|(^|-)code(-|$)/i;
/** 「DeepSeek 的 deepseek-coder」；名字里已有厂商名时只写名字 */
function whose(
  o: { readonly vendor: string; readonly displayName: string },
  ctx: ArticleContext,
): string {
  const vendor = ctx.vendorName(o.vendor);
  const words = vendor.split(/\s+/).filter((w) => w.length >= 2);
  const named = words.some((w) => o.displayName.toLowerCase().includes(w.toLowerCase()));
  return escapeHtml(named ? o.displayName : `${vendor} 的 ${o.displayName}`);
}

type Tip = (ctx: ArticleContext) => string | null;

const pairText = (o: Offering, ctx: ArticleContext): string =>
  `每百万 tokens 输入 ${money(o.input, o.currency, ctx.usdCny)}、输出 ${money(o.output, o.currency, ctx.usdCny)}`;

const domesticTip: Tip = (ctx) => {
  const [best] = cheapestCn(ctx.offerings ?? [], 1);
  if (!best) return null;
  return `国内厂商里，官方价最便宜的通用模型现在是 ${whose(best, ctx)}，${pairText(best, ctx)}。`;
};

const usable = (o: Offering): boolean =>
  OFFICIAL_PLATFORMS.has(o.platform) &&
  o.status === "active" &&
  !o.stale &&
  !o.isFree &&
  (o.input ?? 0) > 0 &&
  (o.output ?? 0) > 0;

const codingTip: Tip = (ctx) => {
  const scored = (ctx.offerings ?? [])
    .filter((o) => usable(o) && CODING.test(`${o.model} ${o.displayName}`))
    .flatMap((o) => {
      const value = blendedCny(o, ctx.usdCny);
      return value === null ? [] : [{ o, value }];
    })
    .toSorted((a, b) => a.value - b.value);
  const best = scored[0]?.o;
  if (!best) return null;
  return `拿来写代码的话，官方价最便宜的编程模型是 ${whose(best, ctx)}，${pairText(best, ctx)}。`;
};

const imageTip: Tip = (ctx) => {
  const best = (ctx.mediaOfferings ?? [])
    .filter(
      (m) =>
        OFFICIAL_PLATFORMS.has(m.platform) &&
        m.unit === "per_image" &&
        m.status === "active" &&
        !m.stale &&
        !m.isFree &&
        (m.output ?? 0) > 0,
    )
    .flatMap((m) => {
      // input、output 都填生成价，混合价就是生成价本身（换算成人民币）
      const value = blendedCny(
        { input: m.output, output: m.output, currency: m.currency },
        ctx.usdCny,
      );
      return value === null ? [] : [{ m, value }];
    })
    .toSorted((a, b) => a.value - b.value)[0]?.m;
  if (!best) return null;
  return `要用 API 画图，官方最便宜的是 ${whose(best, ctx)}，默认档 ${mediaMoney(best.output, best.currency, "per_image", ctx.usdCny)}。`;
};

export const TIPS: readonly Tip[] = [domesticTip, codingTip, imageTip];

/** 按日期轮换；轮到的场景没数据时换下一个 */
export function savingsTip(date: string, ctx: ArticleContext): string | null {
  const start = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS) % TIPS.length;
  for (let i = 0; i < TIPS.length; i += 1) {
    const text = TIPS[(start + i) % TIPS.length]?.(ctx);
    if (text) return text;
  }
  return null;
}

export function tipSection(text: string): string {
  return `<section style="margin:28px 0 0;padding:14px 16px;border-radius:10px;background:#fff8e6;"><p style="margin:0;font-size:15px;line-height:1.5;font-weight:700;color:#b45309;">顺便说一句</p><p style="margin:6px 0 0;font-size:14px;line-height:1.75;color:${COLOR.text};">${text}</p><p style="margin:6px 0 0;font-size:12px;line-height:1.6;color:${COLOR.muted};">看图、长上下文、免费这些场景各自最便宜的是谁，网站的「榜单」页都列着。</p></section>`;
}
