/**
 * 报价备注（offering.notes）的英文显示。
 * 备注由价格管线和人工数据源写成中文；英文页按下面的规则翻译，
 * 没有规则能翻译的中文备注在英文页不显示（宁可少一句说明，也不在英文页露出中文）。
 */
import type { Locale } from "./locale";

type Rule = readonly [RegExp, (m: RegExpMatchArray) => string];

// 中日韩文字与全角标点（用 Unicode 区段写，避免源码里出现全角空格）
const CJK = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/u;

/** 括号里的补充说明，按「，」拆开逐段翻译 */
const DETAIL_RULES: readonly Rule[] = [
  [/^另有 Flex 档 ([\d.]+)×$/, (m) => `Flex tier also available at ${m[1]}×`],
  [/^响应较慢$/, () => "slower"],
  [/^官方折扣 (\d+%)$/, (m) => `official discount ${m[1]}`],
  [/^[\w.]+$/, (m) => m[0]],
];

function translateDetail(detail: string | undefined): string | null {
  if (!detail) return "";
  const parts = detail.split("，").map((part) => translateWith(DETAIL_RULES, part.trim()));
  return parts.every((p): p is string => p !== null) ? ` (${parts.join(", ")})` : null;
}

/** 「0点～2点/8点～24点」→「0:00–2:00 / 8:00–24:00」 */
const hours = (s: string): string =>
  s
    .replace(/(\d+)点/g, "$1:00")
    .replace(/～/g, "–")
    .replace(/\//g, " / ");

const withDetail =
  (prefix: (m: RegExpMatchArray) => string, group: number) =>
  (m: RegExpMatchArray): string => {
    const detail = translateDetail(m[group]);
    return detail === null ? "" : `${prefix(m)}${detail}`;
  };

const RULES: readonly Rule[] = [
  [
    /^青云国际站最低倍率分组「(.+)」×([\d.]+)，不向中国大陆提供服务$/,
    (m) => {
      const group = (m[1] ?? "")
        .replace("限时特价", "Limited-time offer")
        .replace("国内模型", "Chinese models")
        .replace("特价", " discount")
        .replace("官转", " upstream")
        .replace("渠道", " ");
      return `Lowest group multiplier (${group.trim()}, ${m[2]}×). Unavailable in mainland China.`;
    },
  ],
  [
    /^经 OpenRouter 的服务商报价(?:（(.+)）)?$/,
    withDetail(() => "Provider price via OpenRouter", 1),
  ],
  [/^(.+?) 官方接口(?:（(.+)）)?$/, withDetail((m) => `${m[1]} official API`, 2)],
  [/^分时段计价$/, () => "Time-of-day pricing"],
  [
    /^分时段计价，表中为高峰时段价格；空闲时段：输入 (\S+)、输出 (\S+)$/,
    (m) => `Time-of-day pricing; table shows peak price; off-peak: input ${m[1]}, output ${m[2]}`,
  ],
  [
    /^models\.dev 社区数据：硅基流动国内站人民币原价换算为美元，以官网为准$/,
    () =>
      "models.dev community data: SiliconFlow China list price in CNY converted to USD; check the official site",
  ],
  [
    /^models\.dev 社区数据：国内站人民币原价换算为美元，以官网为准$/,
    () =>
      "models.dev community data: China-site list price in CNY converted to USD; check the official site",
  ],
  [
    /^旧平台型号，新购请用 TokenHub$/,
    () => "Legacy platform model; use TokenHub for new purchases",
  ],
  [/^翻译模型$/, () => "Translation model"],
  [
    /^部分价格限时(\d)折，表中为原价$/,
    (m) =>
      `Some prices ${100 - Number(m[1]) * 10}% off for a limited time; table shows list prices`,
  ],
  [
    /^搜索增强另计 ([\d.]+) 元\/次$/,
    (m) => `Search augmentation billed separately at ¥${m[1]} per call`,
  ],
  [
    /^部分档位按输出长度另行计价，详见官网$/,
    () => "Some tiers are priced by output length; see the official site",
  ],
  [/^(.+) 系列同价$/, (m) => `Same price across the ${m[1]} series`],
  [
    /^高峰时段（([\d:]+)-([\d:]+)）价格；空闲时段（([\d:]+)-次日([\d:]+)）更低$/,
    (m) => `Peak-hour price (${m[1]}–${m[2]}); off-peak (${m[3]}–${m[4]} next day) is lower`,
  ],
  [/^官方标注即将下线$/, () => "Marked by the provider as retiring soon"],
  [
    /^官方「永久五折」，表中为折后价（实际扣费）；原价：输入 (\S+)、输出 (\S+)$/,
    (m) =>
      `Official permanent 50% off; table shows the discounted (billed) price; list price: input ${m[1]}, output ${m[2]}`,
  ],
  [
    /^缓存写入（TTL 1h）(\S+) \/ MTok，默认 TTL 5min$/,
    (m) => `Cache write (1h TTL) ${m[1]} / MTok; default TTL 5 min`,
  ],
  [
    /^(\d{4}-\d{2}-\d{2}) 前限时按目录价的 (\d+%) 结算，表中为目录价$/,
    (m) => `Billed at ${m[2]} of list price until ${m[1]}; table shows list prices`,
  ],
  [
    /^空闲时段价格（单位同标准价）：输入 (\S+)、缓存命中 (\S+)、输出 (\S+)$/,
    (m) => `Off-peak price (same units): input ${m[1]}, cached input ${m[2]}, output ${m[3]}`,
  ],
  [
    /^表中为 (\S+) 的价格；(\S+)：输入 (\S+)、输出 (\S+)$/,
    (m) =>
      `Table shows the ${hours(m[1] ?? "")} price; ${hours(m[2] ?? "")}: input ${m[3]}, output ${m[4]}`,
  ],
];

function translateWith(rules: readonly Rule[], text: string): string | null {
  for (const [pattern, render] of rules) {
    const m = text.match(pattern);
    if (m) {
      const out = render(m);
      return out && !CJK.test(out) ? out : null;
    }
  }
  return null;
}

/** 按页面语言返回要显示的备注；英文页翻译不了的中文备注返回 null（不显示） */
export function localizeNote(notes: string | null | undefined, locale: Locale): string | null {
  if (!notes) return null;
  if (locale === "zh" || !CJK.test(notes)) return notes;
  return translateWith(RULES, notes.trim());
}
