import { expect, it } from "vitest";
import { parseChipper } from "../../src/sources/chipperai";
import { parseZzz } from "../../src/sources/zhizengzeng";
it("ChipperAI 仅取默认分组人民币文本价", () => {
  const a = {
    id: "gpt-6-sol",
    category: "chat",
    billing_mode: "token",
    quoted_groups: ["default"],
    default_rmb_in_1m: 6.7,
    default_rmb_out_1m: 33.5,
    vip_rmb_in_1m: 1,
  };
  expect(
    parseChipper({
      models: [a, { ...a, quoted_groups: ["vip"] }, { ...a, billing_mode: "fixed" }],
    }),
  ).toMatchObject([{ currency: "CNY", input: 6.7, output: 33.5 }]);
  expect(() => parseChipper({ models: [] })).toThrow();
});
it("智增增开发版按文档公式换算，过滤阶梯价、下线型号与不明币种", () => {
  const row = (x: string) => `<tr><td>${x}</td><td>$4 /1M tokens</td><td>$20 /1M tokens</td></tr>`;
  const html = `国外模型比官方多5%<table><thead><tr><th>模型</th><th>提问价格(官方)</th><th>回答价格(官方)</th></tr></thead><tbody>${row("claude-opus-5-6")}${row("<del>gpt-5</del>")}${row("gpt-6-sol").replace("$4", "$4-7")}${row("gpt-5").replace("$4", "￥4")}</tbody></table>`;
  expect(parseZzz(html, "$0.00552*7.2*1.05=0.042923元")).toMatchObject([
    { currency: "CNY", input: 30.24, output: 151.2 },
  ]);
  expect(() => parseZzz(html, "未知费率")).toThrow();
});
