# ai-api-price-mcp

**English** | [中文](#中文)

[![mypicko/ai-api-price MCP server](https://glama.ai/mcp/servers/mypicko/ai-api-price/badges/score.svg)](https://glama.ai/mcp/servers/mypicko/ai-api-price)

An [MCP](https://modelcontextprotocol.io) server that lets Claude, Cursor and other AI assistants answer "how much does this model cost, and where is it cheapest?" with **daily-updated prices** for 2,000+ offerings across 30 platforms: official APIs (OpenAI, Anthropic, Google, DeepSeek, Qwen, GLM, Kimi…), aggregators (OpenRouter, SiliconFlow), clouds (Azure, Bedrock, Vertex) and inference providers (Together, Fireworks, DeepInfra, Groq).

Data comes from the free, open JSON API of [AI API Price Board](https://promptso.top/). No API key needed.

## Tools

| Tool               | What it does                                                             |
| ------------------ | ------------------------------------------------------------------------ |
| `search_models`    | Fuzzy-find models by name; shows slug, context window and cheapest price |
| `get_model_prices` | One model's prices on every platform, cheapest first, with source links  |
| `find_cheapest`    | Cheapest models, filtered by keywords, vendor and minimum context window |
| `compare_models`   | 2–6 models side by side, including monthly cost for your usage           |
| `estimate_cost`    | Cost of N input + M output tokens for one model on every platform        |

All tools are read-only. Prices are per 1M tokens, in USD or CNY.

## Install

**Claude Code**

```bash
claude mcp add ai-api-price -- npx -y ai-api-price-mcp
```

**Claude Desktop / Cursor / any MCP client** (`claude_desktop_config.json`, `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "ai-api-price": {
      "command": "npx",
      "args": ["-y", "ai-api-price-mcp"]
    }
  }
}
```

Requires Node.js 20+.

Then just ask: _"What's the cheapest model with a 1M context window?"_, _"Compare GPT and Claude Sonnet for 50M input tokens a month"_, _"Where can I buy DeepSeek cheapest?"_

## Try it on Glama

On the [Glama listing](https://glama.ai/mcp/servers/mypicko/ai-api-price) you can browse the server's tools, check its quality score, and test it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing.

## Configuration

| Variable    | Default                                                         | Meaning                                                                 |
| ----------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `AIPB_SITE` | `https://promptso.top/,https://mypicko.github.io/ai-api-price/` | Data sites to try in order (comma separated), e.g. a self-hosted mirror |

Data is cached in memory for one hour (the source updates once a day). Requests carry the User-Agent `ai-api-price-mcp/<version>` so the site can count MCP usage; your questions and tool arguments are never sent.

---

## 中文

让 Claude、Cursor 等 AI 助手直接回答「这个模型多少钱、哪里买最便宜」的 MCP 服务。数据来自 [AI API 价格榜](https://promptso.top/) 的免费开放接口，每天更新，覆盖 30 个平台、2000 多条报价，不需要 API Key。

**安装（Claude Code）**：

```bash
claude mcp add ai-api-price -- npx -y ai-api-price-mcp
```

其他客户端在 MCP 配置里加上 `"command": "npx", "args": ["-y", "ai-api-price-mcp"]` 即可（需要 Node.js 20+）。

然后直接问：「百万上下文里最便宜的模型是哪个？」「对比 GPT 和 Claude Sonnet，每月 5000 万输入 token 各要多少钱？」「DeepSeek 在哪个平台买最便宜？」查询人民币价格时说明「用人民币」即可。

## License

MIT
