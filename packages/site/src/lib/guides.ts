import { goTargets } from "./go";
import type { SiteModel } from "./site-model";
export const providers = (m: SiteModel) => goTargets(m).filter((t) => !t.key.startsWith("s-"));
export const guides = [
  {
    slug: "claude-api",
    title: "Claude API 哪个平台更便宜？同版本价格对比",
    desc: "按模型版本对比有效付费报价。混合价按输入和输出 3∶1 加权，单位为元 / 百万 Token。国内支付与访问条件请在选购说明中单独核对。",
  },
  {
    slug: "minimax-h3",
    title: "MiniMax H3 生成一条视频多少钱？",
    desc: "先核对 H3、Max 或 Evo 版本，再选择画质与时长。未标注 Turbo 的报价不能当作 Turbo 价格。",
  },
  {
    slug: "seedance",
    title: "Seedance 2.0 视频生成价格与分段成本",
    desc: "按版本和清晰度查看每秒报价。Fast、Mini 与标准版分开计价。长视频可按单段上限拆分，末段不足最低秒数时按最低秒数计算。",
  },
  {
    slug: "coding-100",
    title: "每月 100 元能买哪些编程套餐？",
    desc: "按月付价格筛选，外币按本站汇率换算。比较额度刷新周期与支持的工具，年付折算价不计入预算。",
  },
  {
    slug: "alipay",
    title: "哪些 AI API 平台支持支付宝充值？",
    desc: "按官方支付文档整理。支付渠道可能受账单地区、实名认证和发票设置影响，充值前请核对结账页面。",
  },
  {
    slug: "openrouter-alternatives",
    title: "OpenRouter 替代平台怎么选？同模型价格对比",
    desc: "按相同模型版本对比 OpenRouter 和其他非官方渠道。优先列出报价差距大的模型，混合价按输入输出 3∶1 计算，单位为元 / 百万 Token。未计入充值手续费。",
  },
];
export const facts: Record<
  string,
  { source: string; payment?: [string, string]; minimum?: [string, string]; sdk?: string }
> = {
  "p-openrouter": {
    source: "https://openrouter.ai/docs/faq",
    payment: [
      "信用卡、USDC。支付宝限账单地区为中国内地、香港、台湾、美国、日本或新加坡且关闭发票的用户",
      "Cards and USDC. Alipay requires billing in mainland China, Hong Kong, Taiwan, US, Japan or Singapore with invoicing off.",
    ],
    minimum: [
      "使用 Coinbase 购入额度最低 5 美元，其他方式待核实",
      "$5 minimum via Coinbase. Other methods unverified.",
    ],
    sdk: "OpenAI SDK",
  },
  "p-siliconflow-cn": {
    source: "https://docs.siliconflow.cn/docs/userguide/faqs/misc_finance",
    payment: [
      "实名认证后可用支付宝、微信支付或对公转账",
      "Alipay, WeChat Pay or corporate transfer after identity verification",
    ],
  },
  "v-deepseek": { source: "https://api-docs.deepseek.com/zh-cn/", sdk: "OpenAI / Anthropic SDK" },
  "v-openai": {
    source: "https://help.openai.com/en/articles/8264644-how-can-i-set-up-prepaid-billing",
    minimum: ["预付费首次购入最低 5 美元", "$5 initial prepaid purchase"],
  },
};
