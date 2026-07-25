# Commoditex Server

Fastify REST API powering Commoditex - real-time price feeds for 60+ assets, AI trading assistant, blockchain explorer, and on-chain trade execution routing.

## Stack

- Node.js + TypeScript
- Express (Fastify-style routing)
- Drizzle ORM + SQLite
- Pino structured logging
- Anthropic Claude (AI assistant)
- Viem (on-chain interaction)
- Yahoo Finance2 (stock prices)

## Getting Started

```bash
npm install
cp .env.example .env
# fill in .env values
npm run dev
```

## Structure

```
src/
  routes/
    stocks/       # Real-time stock prices (Yahoo Finance)
    crypto/       # Crypto prices (CoinGecko)
    hl/           # Hyperliquid perp markets (232 markets)
    anthropic/    # AI chat + trade execution
    explorer/     # On-chain transaction history
    synth/        # UnihoodSynth contract interaction
    chain/        # Robinhood Chain stats
    logos/        # Asset logo serving
    tx/           # Transaction submission
    auth/         # Wallet auth
  lib/
    chain.ts      # Viem client config for Robinhood Chain
    crypto.ts     # CoinGecko price feed
    jitPrice.ts   # Just-in-time price oracle
    logger.ts     # Pino logger setup
    oracleCron.ts # Price refresh cron jobs
lib/
  api-zod/        # Shared Zod schemas
  db/             # Drizzle schema + queries
  integrations-anthropic-ai/  # Anthropic client wrapper
```

## API Routes

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/stocks/prices` | Live stock prices (25 assets) |
| GET | `/api/crypto/prices` | Live crypto prices (35 assets) |
| GET | `/api/hl/markets` | Hyperliquid perp markets |
| POST | `/api/anthropic/chat` | AI assistant message |
| GET | `/api/explorer/swaps` | On-chain swap history |
| GET | `/api/chain/stats` | Robinhood Chain stats |
| GET | `/api/logos/:symbol` | Asset logo image |

## Author

[@commoditexdev](https://github.com/commoditexdev)
