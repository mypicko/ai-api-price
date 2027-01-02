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
    title: "每月 100 元能买哪些 Coding Plan？",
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
export interface ProviderFact {
  /** 官方文档链接；核验日期见 verified，缺省为 2027-01-01 */
  source: string;
  verified?: string;
  payment?: [string, string];
  minimum?: [string, string];
  sdk?: string;
  welcome?: [string, string];
  terms?: [string, string];
}

const airoute: ProviderFact = {
  source: "https://airoute.pro/pricing",
  verified: "2027-01-02",
  payment: [
    "USDT、支付宝、微信支付及本地钱包，无需信用卡",
    "USDT, Alipay, WeChat Pay and local wallets; no credit card required",
  ],
  minimum: [
    "5 美元（或 10 元）起按量充值，余额不过期，充值 0 手续费",
    "Top-ups from $5 (or ¥10); balance never expires, 0% top-up fee",
  ],
  sdk: "OpenAI / Anthropic / Gemini SDK",
  terms: [
    "15 美元及以上的未使用现金充值 7 天内可退（扣 5% 手续费）；5/10/30 美元起步档与 USDT 充值不退款",
    "Unused fiat top-ups of $15+ refundable within 7 days (5% fee); $5/¥10/¥30 starter tiers and USDT non-refundable",
  ],
};

export const facts: Record<string, ProviderFact> = {
  "p-openrouter": {
    source: "https://openrouter.ai/docs/faq",
    payment: [
      "信用卡、USDC。支付宝限账单地区为中国内地、香港、台湾、美国、日本或新加坡且关闭发票的用户",
      "Cards and USDC. Alipay requires billing in mainland China, Hong Kong, Taiwan, US, Japan or Singapore with invoicing off",
    ],
    minimum: [
      "使用 Coinbase 购入额度最低 5 美元，其他方式待核实",
      "$5 minimum via Coinbase. Other methods unverified",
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
  "v-deepseek": {
    source: "https://api-docs.deepseek.com/zh-cn/",
    sdk: "OpenAI / Anthropic SDK",
  },
  "v-openai": {
    source: "https://help.openai.com/en/articles/8264644-how-can-i-set-up-prepaid-billing",
    minimum: ["预付费首次购入最低 5 美元", "$5 initial prepaid purchase"],
  },
  "p-88api": {
    source: "https://88api.ai/business/referral/",
    verified: "2027-01-02",
    payment: [
      "在线充值支持支付宝、Alipay 全球、Stripe、USDT",
      "Online top-up via Alipay, Alipay Global, Stripe or USDT",
    ],
  },
  "p-foyton": {
    source: "https://www.fytapi.com/docs",
    verified: "2027-01-02",
    sdk: "OpenAI / Anthropic Messages / Gemini 兼容",
  },
  "p-airoute-eco": airoute,
  "p-airoute-core": airoute,
  "p-airoute-prime": airoute,
  "p-airoute-image": airoute,
  "p-qingyuntop": {
    source: "https://topdocs.qingyuntop.ai/zh-CN",
    verified: "2027-01-02",
    payment: [
      "文档未列明充值渠道；企业、高校可联系客服对公转账、签合同、开专票",
      "Top-up channels not listed; enterprise and campus users can contact support for corporate transfer, contracts and invoices",
    ],
    sdk: "OpenAI 兼容，也支持 Gemini / Anthropic 原生格式",
    terms: [
      "文档写明仅面向非中国大陆用户提供海外模型接入服务；不同分组的渠道和倍率不同",
      "Docs state overseas model access is for users outside mainland China; groups differ in upstream channel and multiplier",
    ],
  },
  "p-novita": {
    source: "https://docs.novita.ai/guides/payment-methods",
    verified: "2027-01-02",
    payment: [
      "通过 Stripe 支付：信用卡/借记卡，部分区域收银台支持 Apple Pay、Link；不支持加密货币",
      "Stripe: credit/debit cards, with Apple Pay or Link where available; crypto not supported",
    ],
    minimum: [
      "手动充值需大于 10 美元；可开启自动充值",
      "Manual top-up must exceed $10; auto top-up available",
    ],
    sdk: "OpenAI 兼容接口",
    terms: [
      "充值后一般不支持退款，服务完全不可用等特殊情况可联系客服申请",
      "Top-ups are generally non-refundable; exceptional cases via support",
    ],
  },
  "p-digitalocean": {
    source: "https://docs.digitalocean.com/platform/billing/manage-payment-methods/",
    verified: "2027-01-02",
    payment: [
      "信用卡/借记卡（Visa、MasterCard、Amex、Discover、银联、Diners、JCB）、PayPal、Google Pay、Apple Pay、支付宝、加密货币钱包（仅部分用户）、美国账户 ACH",
      "Credit/debit cards (Visa, MasterCard, Amex, Discover, UnionPay, Diners, JCB), PayPal, Google Pay, Apple Pay, Alipay, crypto wallets (limited), ACH for US accounts",
    ],
    minimum: [
      "无需预付充值，按量月结；无历史账单的新团队余额达到 25 美元时自动扣款",
      "No prepayment required, monthly billing; new teams without billing history auto-charge at $25",
    ],
    terms: [
      "账单按月结算，余额每月 1 日到期；可随时手动预付款",
      "Billed monthly, due on the 1st; manual prepayments allowed anytime",
    ],
  },
  "v-alibaba": {
    source: "https://help.aliyun.com/zh/user-center/user-guide/add-funds/",
    verified: "2027-01-02",
    payment: [
      "支付宝、银联在线支付、个人/企业网银、对公汇款；不支持花呗和信用卡",
      "Alipay, UnionPay, personal/corporate online banking, corporate remittance; no Huabei or credit cards",
    ],
    minimum: [
      "未标明最低充值；开通服务前需完成实名认证且账户余额不小于 0 元",
      "No minimum stated; real-name verification and a non-negative balance required",
    ],
    sdk: "OpenAI 兼容接口（DashScope 兼容模式）",
    welcome: [
      "首次开通百炼赠送各模型新人免费额度（有效期 90 天，仅华北2·北京地域模型），需先实名认证",
      "New Bailian users get free model quotas for 90 days (Beijing region models only), after real-name verification",
    ],
    terms: [
      "按分钟级出账、按月结算；免费额度用完后自动转为按量付费",
      "Usage billed per minute and settled monthly; auto-converts to pay-as-you-go after free quota",
    ],
  },
  "v-tencent": {
    source: "https://cloud.tencent.com/document/api/555/7425",
    verified: "2027-01-02",
    payment: [
      "微信支付、QQ 钱包、网银支付（个人/企业）；大额可用对公汇款（银企直连专属账号）；在线充值暂不支持支付宝",
      "WeChat Pay, QQ Wallet, personal/corporate online banking; corporate remittance for large amounts; Alipay not supported online",
    ],
    minimum: [
      "在线充值最低 0.01 元；微信、QQ 钱包单笔限额 50,000 元",
      "Online recharge from ¥0.01; WeChat/QQ Wallet capped at ¥50,000 per transaction",
    ],
    sdk: "OpenAI 兼容接口（TokenHub，/v1）",
    welcome: [
      "TokenHub 控制台可领免费资源包（额度与可用模型以页面为准）",
      "Free quota packs can be claimed in the TokenHub console (amounts and models as shown)",
    ],
    terms: [
      "需注册腾讯云并完成实名认证；按量后付费为主，也可购买 Token Plan 订阅套餐",
      "Tencent Cloud account and identity verification required; pay-as-you-go plus optional Token Plan subscription",
    ],
  },
  "p-deepinfra": {
    source: "https://deepinfra.com/pricing/",
    verified: "2027-01-02",
    payment: [
      "需先绑定银行卡或预付费；具体支付渠道以后台为准",
      "Card or prepaid balance required; exact channels shown in dashboard",
    ],
    minimum: [
      "无最低预充要求，按量后付；Tier 1 账户账单阈值 20 美元",
      "No minimum prepayment, postpaid; Tier 1 invoicing threshold is $20",
    ],
    sdk: "OpenAI / Anthropic 兼容接口",
    terms: [
      "需先绑卡或预付费才能调用；消费达到各档阈值（20/100/500 美元…）即出账",
      "Card or prepay required before use; invoices at tier thresholds ($20/$100/$500…)",
    ],
  },
  "p-fireworks": {
    source:
      "https://docs.fireworks.ai/faq-new/billing-pricing/how-does-billing-and-credit-usage-work",
    verified: "2027-01-02",
    payment: [
      "预付额度制：添加有效支付方式后购买额度（Stripe 收款，可开自动充值）；企业客户可联系销售后付费",
      "Prepaid credits: add a payment method then buy credits (Stripe, auto-reload available); postpaid for contracted customers",
    ],
    minimum: [
      "未标明最低充值；新账户赠送 1 美元额度",
      "No minimum stated; new accounts get $1 credit",
    ],
    sdk: "OpenAI / Anthropic 兼容 API",
    terms: [
      "需添加有效支付方式和账单地址；额度用尽且未开自动充值会暂停服务；可单独设置月消费上限",
      "Valid payment method and billing address required; usage pauses at zero credits without auto-reload; monthly spend limit configurable",
    ],
  },
  "p-together": {
    source: "https://docs.together.ai/docs/billing-credits",
    verified: "2027-01-02",
    payment: [
      "信用卡/借记卡（自动充值仅支持卡），也支持美国银行账户 ACH 转账（1–3 个工作日）",
      "Credit/debit card (auto-recharge card only), or US bank ACH (1–3 business days)",
    ],
    minimum: [
      "全预付、无免费试用：组织首次至少充 15 美元，之后每次最低 5 美元",
      "Fully prepaid, no free trial: $15 minimum first purchase per org, then $5 minimum",
    ],
    sdk: "OpenAI 兼容接口",
    terms: [
      "余额为 0 时 API 暂停；额度不过期",
      "API pauses at zero balance; credits do not expire",
    ],
  },
};
