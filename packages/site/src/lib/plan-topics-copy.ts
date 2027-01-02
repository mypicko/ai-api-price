/**
 * 编程套餐专题页的手写文案和结论模板。专题只有中文版，所以放在这里而不是 zh.json / en.json（两者要求键一致）。
 * 手写文字里不写套餐价格；价格、数量和推荐结果都在构建时从数据算出。
 */
import type { PlanTopicId, TopicResult, TopicRow } from "./plan-topics";
import { DEFAULT_ASSUMPTIONS } from "./plans";
import { formatPrice } from "./shared-client";

export interface TopicCopy {
  readonly title: string;
  /** 专题链接上的短名称 */
  readonly short: string;
  readonly description: string;
  readonly faq: readonly { readonly q: string; readonly a: string }[];
}

const { inputTokens, outputTokens, cacheHitRate } = DEFAULT_ASSUMPTIONS;
const INPUT = `输入 ${inputTokens / 10_000} 万 tokens`;
const OUTPUT = `输出 ${outputTokens.toLocaleString("en-US")} tokens`;
const CACHE = `缓存命中 ${Math.round(cacheHitRate * 100)}%`;

/** 「按情况选」下方对回本次数的解释 */
export const TOPIC_BREAK_EVEN_NOTE = `回本次数 = 月费 ÷ 按量付费一次的费用（每次${INPUT}、${OUTPUT}，${CACHE}）。各套餐按各自的模型计价，次数少不代表更便宜。`;

export const TOPIC_COPY: Readonly<Record<PlanTopicId, TopicCopy>> = {
  "under-50": {
    title: "50 元以内的 AI Coding Plan",
    short: "50 元以内",
    description: "列出月费 50 元以内的 AI Coding Plan，对比额度、回本次数和退订规则。",
    faq: [
      {
        q: "便宜的套餐够用吗？",
        a: "看你的用量。官方没公布额度的，没法提前算准。可以先买一个月，用真实项目跑几天，再决定要不要续。",
      },
      {
        q: "回本次数是什么意思？",
        a: "每月用到这么多次，套餐才比按量付费便宜。它只比较价格，不代表额度够用。",
      },
    ],
  },
  "under-140": {
    title: "20 美元能买什么 AI Coding Plan",
    short: "20 美元预算",
    description: "国内 140 元以内、国际 20 美元以内的 AI Coding Plan，放在一起对比月费和额度。",
    faq: [
      {
        q: "国际套餐在国内能用吗？",
        a: "不一定。厂商对使用地区和付款方式可能有限制，下单前先看官方的支持地区说明。",
      },
      {
        q: "国内和国际套餐怎么放在一起比？",
        a: "国际套餐按最近的汇率折成人民币后排序，实际扣款以付款时的汇率为准。",
      },
    ],
  },
  china: {
    title: "国内 AI Coding Plan 买谁家",
    short: "国内买谁家",
    description: "国内各家 AI Coding Plan 最低档的月费、额度和退订规则对比。",
    faq: [
      {
        q: "为什么每种套餐只列最低档？",
        a: "方便先比较入门价格。更高的档位在「全部套餐」里。",
      },
      {
        q: "各家额度能直接比吗？",
        a: "不能。有的按积分，有的按调用次数，有的只说是低档的几倍，口径不一样。",
      },
    ],
  },
  "claude-code": {
    title: "Claude Code 能接哪些国产 Coding Plan",
    short: "接 Claude Code",
    description: "官方文档写明支持 Claude Code 的国产 Coding Plan，附接入文档和月费。",
    faq: [
      {
        q: "接上以后用的是 Claude 模型吗？",
        a: "不是。操作界面还是 Claude Code，背后的模型由套餐厂商提供。",
      },
      {
        q: "怎么接？",
        a: "打开表格里的「接入文档」，按官方步骤配置。套餐用的 Key 和接口地址可能与按量付费不同，不要填混。",
      },
    ],
  },
  "plan-or-api": {
    title: "AI 编程：买套餐还是按量付费",
    short: "套餐还是按量",
    description: "每月用到多少次，Coding Plan 才比按量付费划算？按各家官方价计算。",
    faq: [
      {
        q: "回本次数怎么算？",
        a: `假设每次请求${INPUT}、${OUTPUT}、${CACHE}，按官方价算出一次的费用，再用月费去除。`,
      },
      {
        q: "超过回本次数就该买吗？",
        a: "还要看额度够不够。官方没公布额度的，建议先买一个月试试。",
      },
      {
        q: "怎么知道自己每月用多少次？",
        a: "先按量付费用几天，在平台账单里看请求次数，再折算成一个月。",
      },
    ],
  },
};

export const topicPlanName = ({ row }: TopicRow): string => `${row.providerName} ${row.name}`;

/** 原币种月费，例如 ¥49.00、$10.00 */
export const topicMonthly = ({ row }: TopicRow): string =>
  formatPrice(row.currency === "CNY" ? row.monthly.cny : row.monthly.usd, row.currency);

export function topicConclusion(id: PlanTopicId, result: TopicResult): string {
  const { rows, cheapest, easiest } = result;
  if (id === "plan-or-api") {
    if (easiest?.perMonth != null) {
      const count = easiest.perMonth.toLocaleString("en-US");
      return `${topicPlanName(easiest)} 最容易回本：每月用到约 ${count} 次，就比按 ${easiest.row.model?.displayName} 官方价按量付费便宜，前提是额度够用。用得比这少，通常先按量付费更合适。`;
    }
  } else if (cheapest) {
    const lead =
      id === "china"
        ? `本站收录 ${rows.length} 种套餐，各取最低档，月费最低的是`
        : `本站收录 ${rows.length} 个，月费最低的是`;
    return `${lead}${topicPlanName(cheapest)}，${topicMonthly(cheapest)}/月。`;
  }
  return "目前没有符合条件的套餐。";
}
