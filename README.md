# Japan Materials Atlas

English-first cards for Japanese materials and the regions that produce them (lacquer, washi, cedar, CLT, igusa and more), built as a static site plus a read-only MCP server so that AI agents can look the facts up too.

- Site: Astro (static). Japanese and English pages.
- Data: Cloudflare D1 schema (`db/schema.sql`). Only values that have a source *and* a human review are published.
- Collector: fetch -> AI draft -> machine validation -> human review -> ingest (`collector/`).
- MCP: read-only remote MCP on Cloudflare Workers (`mcp/`).
- This repository contains code and screenshots only; the collected dataset is not included.

## Run locally

```sh
npm install
npm run db:init        # local D1 schema (idempotent)
npm run demo:seed      # three sample entries
npm run dev            # http://localhost:4431 (preview mode)
npm run build          # production build + quality checks
npm run mcp:install && npm run mcp:dev   # MCP at http://localhost:8787/mcp
```

| Command | What it does |
|---|---|
| `npm run collect` | fetch new items from configured sources into `staging/raw/` |
| `npm run validate -- <draft>` | machine validation of a draft |
| `npm run review -- <validated>` | human review step |
| `npm run ingest -- <validated> --reviewer <name>` | load into the local D1 |
| `npm run quality` / `-- --release` | quality gate (use `--release` before publishing) |

## Layout

| Path | Role |
|---|---|
| `src/` | site (pages, views, components, ja/en strings) |
| `db/schema.sql` | database schema (see `spec/DB_SPEC.md`) |
| `collector/` | collect -> draft -> validate -> review -> ingest |
| `mcp/` | read-only MCP server |
| `scripts/` | DB export and quality checks |
| `docs/screenshots/` | screenshots of the site |

## Principles

- No value is published without a source and a human check.
- No personal data or credentials are handled; secrets belong in `.dev.vars` (git-ignored).
- Deploys, domain purchases and writes to a production database are manual steps by the operator.
