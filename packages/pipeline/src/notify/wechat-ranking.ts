/**
 * 公众号文章共用的排行：国内最便宜的大模型（周报排行、日报省钱建议都用）。
 */
import type { Offering } from "@aipb/shared";

export const RANKING_SIZE = 10;

export const blended = (o: Offering): number => ((o.input ?? 0) * 3 + (o.output ?? 0)) / 4;
/** OCR、翻译、向量、语音等专用模型不进「大模型」排行 */
const SPECIALIZED =
  /ocr|translat|(^|[-_ ])mt\d*([-_ ]|$)|embed|rerank|analysis|tts|asr|audio|speech/i;
/** 带日期的快照版（「Qwen Flash (2025-07-28)」）和 -latest 别名与主版本同价时只留主版本 */
const baseName = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\s*\(\d{4}-\d{2}-\d{2}\)$/, "")
    .replace(/[-_]\d{4}-?\d{2}-?\d{2}$/, "")
    .replace(/[-_ ]latest$/, "")
    .replace(/[\s_]+/g, "-");

export function cheapestCn(
  offerings: readonly Offering[],
  size = RANKING_SIZE,
): readonly Offering[] {
  return offerings
    .filter(
      (o) =>
        o.platform === "official-cn" &&
        o.status === "active" &&
        !o.stale &&
        !o.isFree &&
        o.currency === "CNY" &&
        o.modalities.includes("text") &&
        (o.input ?? 0) > 0 &&
        (o.output ?? 0) > 0,
    )
    .filter((o) => !SPECIALIZED.test(`${o.model} ${o.displayName}`))
    .toSorted((a, b) => blended(a) - blended(b) || a.displayName.length - b.displayName.length)
    .filter((o, i, list) => {
      const key = `${o.vendor}|${baseName(o.displayName)}|${o.input}|${o.output}`;
      return (
        list.findIndex(
          (x) => `${x.vendor}|${baseName(x.displayName)}|${x.input}|${x.output}` === key,
        ) === i
      );
    })
    .slice(0, size);
}
