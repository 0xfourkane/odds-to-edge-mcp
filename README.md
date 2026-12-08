# Odds to Edge MCP server

[![Odds to Edge MCP server on Glama](https://glama.ai/mcp/servers/0xfourkane/odds-to-edge-mcp/badges/score.svg)](https://glama.ai/mcp/servers/0xfourkane/odds-to-edge-mcp)

An [MCP](https://modelcontextprotocol.io) server that does the trading math for **Polymarket** and **Kalshi**: fees, break-even, expected value, Kelly stakes, arbitrage and Monte Carlo simulations. Give it a market link and your own estimate, and it reads the live order book and works out what the trade costs and whether it is worth it.

It is free, needs no account and no API key, and only reads public market data.

The same calculations run the calculators on [oddstoedge.com/en/tools/](https://oddstoedge.com/en/tools/). Every tool answer includes a link to the matching calculator with your inputs filled in.

## Server URL

```
https://oddstoedge.com/mcp
```

Remote server over Streamable HTTP, stateless, no sign-in.

## Setup

### Claude (claude.ai and desktop app)

1. Open **Customize**, then **Connectors**.
2. Click **Add custom connector**.
3. Paste the server URL and click **Add**.
4. Start a new chat and ask about a market.

### ChatGPT

1. Open **Settings**, then **Plugins**.
2. Add a custom MCP server.
3. Paste the server URL and save.
4. Start a new chat and ask about a market.

### Cursor

Add the server to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "odds-to-edge": { "url": "https://oddstoedge.com/mcp" }
  }
}
```

### Claude Code

```sh
claude mcp add --transport http odds-to-edge https://oddstoedge.com/mcp
```

Other apps that support remote MCP servers connect with the same URL.

## Try it on Glama

The server is listed on [Glama](https://glama.ai/mcp/servers/0xfourkane/odds-to-edge-mcp). There you can browse the tools and try the server online in the MCP Inspector, without installing anything.

## Tools

Prices are in cents (41 means 41¢ or $0.41), estimates and probabilities in percent.

| Tool | What it does |
| --- | --- |
| `analyze_market` | Reads a Polymarket or Kalshi market from its link and, for the side you buy, returns bid and ask, fee, break-even, expected value and a Kelly stake. |
| `find_arbitrage` | Compares the same event on Polymarket and Kalshi and checks whether Yes on one plus No on the other costs less than $1.00 after fees. |
| `fee_rates` | All taker and maker fee rates of Polymarket (by category) and Kalshi, with source and the date they were last checked. |
| `fee_calculator` | Fee, total cost and break-even chance of a trade for a price and a size. |
| `odds_converter` | Converts a price, a probability, decimal, American or fractional odds into all other formats. |
| `expected_value` | Expected profit, edge and expected return of a trade at your own estimate, after fees. |
| `kelly_stake` | Stake for your bankroll and estimate by the Kelly formula, with the fee added to the price. |
| `monte_carlo` | Simulates many runs of a strategy and returns the spread of outcomes, drawdowns and losing streaks. |

### Examples

Each example shows the arguments of one tool call. In a chat you just ask the question; the model fills in the arguments.

**`analyze_market`** – "I give the Fed a 50% chance to hold in December. Is No worth buying?"

```json
{ "url": "https://kalshi.com/markets/kxfeddecision/kxfeddecision-26dec", "market": "Fed maintains rate", "side": "no", "estimate": 50 }
```

If an event has several markets, pass `market` (name or ticker); without it, the server lists the open markets.

**`find_arbitrage`** – "Is there an arbitrage between Polymarket and Kalshi on the Fed decision?"

```json
{
  "polymarket_url": "https://polymarket.com/event/fed-decision-in-december-20260729232808632",
  "kalshi_url": "https://kalshi.com/markets/kxfeddecision/kxfeddecision-26dec",
  "polymarket_market": "No change",
  "kalshi_market": "Fed maintains rate",
  "budget": 1000
}
```

**`fee_rates`** – "What are Polymarket's current fees?"

```json
{ "platform": "polymarket" }
```

**`fee_calculator`** – "What do 200 Yes shares at 41¢ cost after fees on Polymarket in Sports?"

```json
{ "platform": "polymarket", "category": "sports", "price": 41, "size": 200 }
```

**`odds_converter`** – "What are American odds of +150 as a probability?"

```json
{ "from": "american", "value": "+150" }
```

**`expected_value`** – "I give the Nets a 45% chance. Is buying 100 shares at 41¢ on Kalshi worth it?"

```json
{ "platform": "kalshi", "price": 41, "size": 100, "estimate": 45 }
```

**`kelly_stake`** – "How much of my $2,000 should I put on this at quarter Kelly?"

```json
{ "bankroll": 2000, "platform": "polymarket", "price": 41, "estimate": 45, "fraction": "quarter" }
```

**`monte_carlo`** – "What happens to $1,000 over 200 such trades at 2% per trade?"

```json
{ "bankroll": 1000, "trades": 200, "price": 41, "estimate": 45, "rule": "pct", "stake": 2 }
```

### Limits

- 60 requests per minute per IP.
- `monte_carlo`: at most 10 calls per minute per IP, and runs × trades at most 400,000 (more runs are cut, and the answer says so). The same inputs give the same result.

## Run locally (stdio)

The server also runs as a local process that talks MCP over stdin and stdout. Your app starts it with `npx`; you need Node.js 22 or later, nothing else is installed globally.

```sh
npx -y github:0xfourkane/odds-to-edge-mcp
```

### Claude Desktop

Open **Settings**, then **Developer**, then **Edit Config**, and add the server to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "odds-to-edge": {
      "command": "npx",
      "args": ["-y", "github:0xfourkane/odds-to-edge-mcp"]
    }
  }
}
```

Restart Claude Desktop afterwards.

### Cursor

Add the server to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "odds-to-edge": {
      "command": "npx",
      "args": ["-y", "github:0xfourkane/odds-to-edge-mcp"]
    }
  }
}
```

To pin a release, append the tag: `github:0xfourkane/odds-to-edge-mcp#v1.0.3`.

The local server has the same eight tools. It reads market data straight from Polymarket and Kalshi and runs Monte Carlo in its own process, with the same limit of runs × trades at most 400,000 per call. There is no rate limit and no result cache. Answers go to stdout; log messages go to stderr.

## Run it locally (HTTP)

Requires Node.js 22 or later.

```sh
git clone https://github.com/0xfourkane/odds-to-edge-mcp.git
cd odds-to-edge-mcp
npm install
npm run dev
```

The server then runs at `http://localhost:8787/mcp` with [Wrangler](https://developers.cloudflare.com/workers/wrangler/). Point any MCP client at that URL, or try it with curl:

```sh
curl -s http://localhost:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"fee_calculator","arguments":{"platform":"polymarket","price":41,"size":100}}}'
```

`wrangler.jsonc` sets up the rate limits, the Durable Object for the Monte Carlo limit and the self-binding that runs simulations in their own call. If a binding is missing, the server logs an error and keeps answering without it.

Other scripts:

```sh
npm test         # unit tests (Vitest)
npm run check    # type check
npm run compile  # compile to dist/ (named so npm does not try to build the package on install from Git)
```

## Project layout

| Path | Contents |
| --- | --- |
| `src/calc/` | Calculation logic without I/O: fees, odds, expected value, Kelly, arbitrage, Monte Carlo. Also exported as `odds-to-edge-mcp/calc`. |
| `src/mcp/markets.ts` | Reads markets and order books from the public Polymarket and Kalshi APIs. |
| `src/mcp/protocol.ts` | MCP over JSON-RPC: `initialize`, `tools/list`, `tools/call`, input validation. |
| `src/mcp/tools.ts` | The eight tools. |
| `src/mcp/handler.ts` | HTTP handler for `/mcp` with rate limits. |
| `src/cloudflare.ts` | Cloudflare classes: `McpSimulator` (Monte Carlo in its own call) and `McpMcLimiter` (Durable Object). |
| `src/worker.ts` | Standalone Worker for local development. |
| `src/stdio.ts` | Local server over stdio (`odds-to-edge-mcp` command). |
| `server.json` | Server description for MCP registries. |

`dist/` is committed so the package installs straight from a Git tag without a build step.

## Using it as a package

```sh
npm install github:0xfourkane/odds-to-edge-mcp#v1.0.3
```

```ts
import { handleMcp, isMcpPath, TOOLS } from 'odds-to-edge-mcp';
export { McpMcLimiter, McpSimulator } from 'odds-to-edge-mcp/cloudflare';

export default {
  async fetch(request, env, ctx) {
    if (isMcpPath(new URL(request.url).pathname)) return handleMcp(request, env, ctx, TOOLS);
    return new Response('Not found', { status: 404 });
  },
};
```

Every release has a Git tag; the version in `package.json` and `server.json` is the same.

## License

[MIT](LICENSE)
