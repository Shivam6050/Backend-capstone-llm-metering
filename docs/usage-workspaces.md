# Usage workspaces

## Product design

An individual opens a time range, finds the workload or model that consumed the most tokens, then reviews actionable prompt patterns. A team owner can follow the same path for a department or member. A member contributes their own sessions. Desk roles and project names come from people familiar with the work. High token volume alone says nothing about the quality of that work.

## System design

The browser reads a Claude Code or Codex CLI JSONL session, or a normalized JSON export. It discards message bodies, paths, and tool results before persistence. Optional prompt analysis runs on the device and saves a small category and a rule flag. Device mode stores events in IndexedDB. Signed-in users can create a shared PostgreSQL workspace and issue expiring, single-use invitations. Membership binds to the signed-in account when redeemed. Owners read the team; members read and write their own activity. Each event records a stable source ID, UTC time, source, model, attributed member, workload, input/output/cached tokens and optional reported USD. A unique key prevents import retries from changing totals.

Reports use UTC calendar boundaries and read only the selected interval. Cloud reads use cursor pagination. Cached input is a subset of input. A missing charge stays unknown; subscription seat prices and observed per-event costs answer different questions. The sample workspace is separate from real activity. Older subscription, simulator and verified OpenAI import tools remain available through Billing tools.

## Operation and scope

Vercel production builds apply migrations when DIRECT_URL (or the MIGRATION_DATABASE_URL override) is configured as a direct connection. Otherwise deploy the schema separately with npm run db:migrate. Preview builds skip migrations. Other hosts can run `npm run db:migrate` against the intended database. The public demo and private device mode run without server credentials. Files selected by employees or normalized events submitted by their instrumentation supply the coverage. Browser chat histories, provider invoices and organization-wide seat polling require separate provider-specific integrations.

The normalized file format is an array of events, each with id, time (ISO with timezone), provider, model, input and output. Optional fields are cached, usd, task, and prompt. The import dialog supplies an example. Per-request data is needed for hourly resolution. Avoid representing a daily rollup as one request. Imported data is user supplied.

## Continuous CLI collection

Sign in, select a workspace, open Data sources and generate a personal collector key. In a local checkout run `npm ci`. Set `LLM_METER_KEY` in the environment and optionally set `LLM_METER_URL` for another deployment or `LLM_METER_TASK` for a workload. Run `npm run collect -- "/path/to/session-or-directory" --watch`. A directory is scanned recursively for JSONL files every minute. Omit the watch flag for one pass. To opt into local rule-based coaching, add `--coach`. Raw transcripts stay on the computer. Each key grants event submission only, for one user in one workspace. Generate a new key to rotate it or revoke it in Data sources. Imports are replay-safe. Keep each input file under 32 MB; unsupported or incomplete files report errors.

## Implementation decisions

| Decision | Reason |
| --- | --- |
| Give first-time visitors a labeled demo, with an empty separate device workspace for imports | Someone can explore the report before sharing credentials or mixing real data with sample activity. |
| Count recorded model events and use UTC calendar windows | Employees in different time zones see matching totals. An event can be one model response within a longer conversation. |
| Separate the per-event ledger from subscription billing | A seat fee, simulated request, actual token count and reported charge have different meanings. |
| Attribute shared imports on the server using the authenticated account | A file cannot claim another employee’s identity. Department membership comes from the owner-issued invitation. |
| Accept local CLI records and a documented JSON event format | Individuals and teams can meter real coding sessions or instrument their own applications without buying a provider admin plan. |
| Include cached tokens in input once and deduplicate by source ID | Cache hits, replayed exports and repeated cumulative snapshots should not inflate the graph. |
| Store prompt flags and optional workload suggestions | Employees can enable coaching without sending their prompt text or repository content to their manager. |
| Use explainable pattern rules and user-supplied scenario prices | Users can inspect the basis for a suggestion. Any cost reduction depends on the model rate, prompt changes and subscription terms. |
| Use device storage for local use and PostgreSQL for shared workspaces | Individuals can start immediately; team data persists across machines behind membership checks. |
| Keep the primary charts flat and responsive | Bars, labels, and rankings remain comparable on small screens and can be explored with a keyboard. |

### Existing Supabase installations

The Vercel release script handles Prisma P3005 by comparing the database against the frozen initial schema. A matching database is baselined through Prisma and receives the pending migrations. A difference stops the release for inspection. The browser calls the Express API, which authenticates the member and scopes queries. A Supabase-specific migration enables row-level security and revokes Data API browser-role privileges on LLM Meter’s tables. Use a backend owner connection or an appropriate privileged backend role for Prisma.
