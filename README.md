# LLM Meter

LLM Meter shows individual and team AI usage by hour, day, month and year. Explore a sample workspace, import a Claude Code or Codex CLI session on your device, or sign in to share attributed usage with a team. The dashboard breaks down input, output, cached tokens and reported costs by person, department, provider, model and workload.

[Open the dashboard](https://backend-capstone-llm-metering-pied.vercel.app/) · [Product, system design and collector setup](docs/usage-workspaces.md) · [CI runs](https://github.com/Shivam6050/Backend-capstone-llm-metering/actions/workflows/ci.yml)

### Native ChatGPT and Claude reporting

Open **Data sources → Native app usage** as a workspace owner. Connect an eligible ChatGPT workspace with its workspace ID and a ChatGPT Admin key scoped to `enterprise.analytics.usage.read`. For an eligible Claude Enterprise organization use an Analytics key scoped to `read:analytics`. The server tests the reporting endpoints before saving the credential with AES-256-GCM encryption. Both sources require the backend’s configured `ENCRYPTION_KEY`.

In **Overview → Native app report**, select a completed UTC day. The dashboard reads the provider at opening and every five minutes while visible. Providers retain usage while the dashboard is closed and can revise published days. The organization total is queried independently of employee rows. Input includes cache reads and applicable cache writes. Missing values stay unavailable. ChatGPT credits and native USD have separate columns. Claude amounts use discounted provider spend before credits. Seat fees and invoice reconciliation belong to the provider’s billing statement.

Download the [native plugin ZIP](https://backend-capstone-llm-metering-pied.vercel.app/llm-meter-plugin.zip) for workspaces accepting plugin uploads. To query this report from a compatible AI client using a connector URL, add the remote MCP endpoint `https://backend-capstone-llm-metering-pied.vercel.app/api/v1/native/mcp`. Select OAuth with automatic client registration, sign in to LLM Meter, and approve a workspace you own. The plugin can read reports for seven days. Revoke access in Data sources. For a separate deployment, set `NATIVE_PUBLIC_ORIGIN` to its public HTTPS origin and route the OAuth well-known discovery paths to the API.

Personal ChatGPT Plus and Claude Pro do not expose a third-party accounting feed for all app conversations. Installing the plugin alone does not grant provider reporting access. Legacy estimation tools and browser prompt counts remain separate from enterprise provider records.

Provider references: [ChatGPT Admin API](https://chatgpt.com/public/admin/api-reference), [Claude Usage and Cost Analytics](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api).

### First session

1. Open **Data sources**, label the workload, and optionally enable local prompt analysis.
2. Choose a session file, inspect the event count, and select **Save activity**. In the sample workspace, this opens a separate device workspace.
3. Open **Attribution** to inspect the largest workloads or model the impact of shorter prompts in **Prompt coach**.
4. For team tracking, sign in, create a workspace in **Team access**, and issue a single-use invite for each contributor. Each member can import or run their own write-only collector.

## Automatic collection from web chats

In **Data sources → Browser connector**, download and unzip the extension. Load the extracted folder in desktop Chrome or Edge using **Manage extensions → Developer mode → Load unpacked**. Sign in to the hosted dashboard, select a workspace, and click **Connect this browser**. In the extension, enable ChatGPT, Claude, or both. Reload open chat tabs once after installation.

**Overview → Browser prompt activity** updates every 20 seconds while the report is visible. Each confirmed submission contributes one prompt and its character count to the chosen period. Attribution comes from the signed-in workspace member. Provider-billed tokens, output, attachments, and subscription charges require a metered source. The extension only observes supported text submissions made after enabling capture.

For private draft suggestions, install [Ollama](https://ollama.com/download) and run:

```sh
ollama pull qwen2.5:1.5b
```

Allow the extension origin in Ollama. On Windows, run the following PowerShell command, quit Ollama from the system tray and reopen it:

```powershell
[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "chrome-extension://eocaopiekmfdkejjeepgpfbbhiogbail", "User")
```

Open the extension on a chat tab and select **Suggest a rewrite**. Review its wording and character count before copying. Local history is optional and stores the most recent ten prompt excerpts, up to 8,000 characters each. Turning it off deletes the excerpts. The upload queue holds the most recent 1,000 unsynced metadata records and retries while the browser is running. Each user can revoke browser uploads independently of CLI collection under **Data sources**.

## Quickstart

Install Docker with Compose. Copy `.env.example` to `.env`, set a PostgreSQL password, and put the same password in both database URLs. URL-encode it in each URL if it contains reserved characters. Generate independent values for `JWT_SECRET` and `ENCRYPTION_KEY` using the command in the example.

```sh
docker compose up --build --wait
```

Open [localhost:3000](http://localhost:3000), create an account, and open the dashboard. The app applies PostgreSQL migrations at startup and the migrations initialize the Free and Pro plans.

For local development outside the application container, use Node.js 22.12+ and an isolated PostgreSQL database. `docker compose up -d db` starts the database alone.

```sh
npm ci
npm ci --prefix client
npm run db:generate
npm run db:migrate
npm run dev
```

Open a second terminal and run `npm run dev --prefix client` for live frontend development.

## Try the usage flows

- **Simulation.** Enter sample token counts in the dashboard. The simulator saves a labeled event, applies your account's quota, and shows the estimate based on the capstone's pinned sample rates.
- **OpenAI usage import.** Add an OpenAI provider subscription with a key that can read Responses API results. Paste the ID of an existing completed GPT-4o text response in **Recent metered usage**. Use a stored standard-tier response from the same OpenAI project. LLM Meter retrieves its token metadata and imports it once per account. The estimated cost uses versioned standard-tier text rates. Other models, service tiers, modalities, tool fees, account discounts, and provider-wide totals are outside this import's scope.
- **CSV.** Select **Export events CSV** to download the same recent ledger with source, token counts, estimated cost, and pricing version. Events imported from OpenAI count against the LLM Meter quota for the UTC month in which they were imported.
- **Provider checks.** The model-list checks for OpenAI and Gemini confirm API access. Supported upstream balance information appears alongside the tracked subscription. Subscription allowances are user-configured.

## API

Use a session cookie from the dashboard or a bearer token from email login. The server derives the account from the authenticated session. Simulator clients can supply an `Idempotency-Key` header. Repeat the same request to replay the result, and use a new key for a different payload.

| Route | Purpose |
| --- | --- |
| `POST /api/v1/generate` | Record a simulated metered event |
| `GET /api/v1/usage` | Get the current UTC month's quota and cost rollup |
| `GET /api/v1/usage-events` | List the latest 100 ledger records |
| `POST /api/v1/usage-events/openai` | Import usage with `{"responseId":"resp_..."}` |
| `GET /api/v1/user/export/usage-events.csv` | Export the latest 100 ledger records |
| `POST /api/v1/checkout/session` | Create a Stripe subscription checkout session |
| `POST /webhooks/stripe` | Apply signed Stripe subscription events |
| `POST /mcp` | JSON-RPC tools for estimates, account usage and provider checks |

Public MCP tools include pricing estimates and provider discovery. Usage reads, recording and sync tools require an authenticated account.

## Stripe test checkout

Set `APP_BASE_URL`, a Stripe test secret, a recurring test Price ID, and a Stripe webhook signing secret. Subscribe the webhook to `checkout.session.completed` and `customer.subscription.created`, `customer.subscription.updated`, and `customer.subscription.deleted`. Sign in, create a checkout session with the API, and open the returned URL. Confirm the signed webhook is received and `GET /api/v1/usage` shows the updated plan. `STRIPE_DEMO_MODE=true` enables a clearly labeled local demo response without Stripe interaction.

## Testing

Use a separate PostgreSQL test database. Set `NODE_ENV=test`, `DATABASE_URL`, `JWT_SECRET`, and `ENCRYPTION_KEY` for the test run.

```sh
npm run db:generate
npm run db:migrate
npm test
npm run build
```

GitHub Actions uses a PostgreSQL service and runs the database tests, production builds, Docker build, and dependency audits. Tests use fixtures for Stripe and OpenAI upstream responses.

## Updating an existing deployment

- Back up PostgreSQL. For a database created with `prisma db push` before migrations were added, compare its schema against `20261209000000_initial`. Once it matches that baseline, run `npx prisma migrate resolve --applied 20261209000000_initial`, then `npm run db:migrate`. A fresh database only needs `npm run db:migrate`.
- Run migrations in the database release job, or set DIRECT_URL (or the MIGRATION_DATABASE_URL override) to a direct PostgreSQL connection to enable migrations during Vercel production builds. Set DATABASE_URL, JWT_SECRET and ENCRYPTION_KEY in the deployment environment.
- Replace any previously committed or default secrets before deploying. Changing the JWT secret invalidates existing sessions. Keys encrypted by the old configuration must be re-entered under the new encryption key. Existing Google sign-in users can recover access through password reset once SMTP is configured.
- Legacy SQLite deployments require an explicit data migration into PostgreSQL. Legacy demo tenant IDs are no longer accepted as account credentials. Older simulator idempotency keys should be retired after updating.

### Personal ChatGPT Plus and Claude Pro history

Open **Personal history** and choose an account-export ZIP or its conversations JSON files, including numbered shards. Preview the detected providers and message count, then choose **Save to this browser**. Import a fresh export for later activity. Repeated message IDs update existing records. The period selector and provider filter control both the chart and conversation ranking.

The browser worker counts visible user and assistant text using the o200k_base reference tokenizer for both providers. These estimates exclude earlier context re-sent by the provider, hidden reasoning, tools and attachments. They do not determine subscription charges or remaining quota. Local browser storage holds only conversation titles, provider and message identifiers, timestamps, roles and counts. Clearing imported history removes those records. Each import supports up to 256 MiB of files and 64 MiB of conversation JSON.

### Live runtime usage and selected exchanges

The [runtime dashboard](https://backend-capstone-llm-metering-pied.vercel.app/?view=runtime) groups measured requests by turn, person and model. The Codex plugin uses PostModelRequest, and the Claude Code bridge accepts OTLP/HTTP JSON on loopback. Both paths use a workspace-scoped collector key and retry undelivered metadata. Optional local Codex coaching pairs a prompt with its final reply for a user-reviewed Ollama rewrite. Ordinary ChatGPT and Claude chats can use the explicit preview_selected_exchange MCP tool. A user confirms estimated counts in their browser before saving. See the [plugin setup guide](client/native-plugin/SETUP.md).
