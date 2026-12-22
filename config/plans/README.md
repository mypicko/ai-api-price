# 编程套餐（Coding Plan）

每个提供方一个 `<provider>.yaml`，格式见 `packages/shared/src/schema.ts` 的 `PlanFileSchema`。
价格页大多只能人工核对（额度规则、限时折扣变化快），`verifiedAt` 写最后核对日期，建议每两周复核一次。

- `breakEvenModel`：用来折算「按量付费一次要多少钱」的模型，取其官方价
- `claudeCode.docUrl`（可选）：官方的 Claude Code 接入文档（https）。只有官方文档写明套餐额度可用于 Claude Code 才填
- `refund`（可选）：`textZh` 是能否退订 / 退款的中文说明（1～100 字），`docUrl` 是依据页面（https）；查不到依据就不填。英文页面不显示
- `quotaKind`：credits（含美元额度）/ points（有公开数字的积分或次数）/ relative（「Pro 的 N 倍」）/ unpublished（官方未公开）
- 没有公开具体额度的，如实写「官方未公开具体额度」，不要估算
