# Verification evidence

The database suite exercises the Express routes against a MongoDB replica set. Stripe and OpenAI upstream responses use test fixtures.

| Check | Evidence |
| --- | --- |
| Sequential and simultaneous metering retries, changed payload conflict | [Metering tests](tests/metering.test.ts) |
| Exact quota boundary, concurrent final calls, past-due response | [Quota tests](tests/quota.test.ts) |
| Anonymous and cross-account access denial | [Security tests](tests/security.test.ts) |
| Signed Stripe webhooks, concurrent duplicate delivery, out-of-order state | [Stripe tests](tests/stripe.test.ts) |
| Provider-reported OpenAI token normalization, duplicate import, account-scoped CSV | [OpenAI import test](tests/openaiUsage.test.ts) |
| Pinned simulated pricing and MCP discovery | [Pricing tests](tests/pricing.test.ts) · [MCP tests](tests/mcp.test.ts) |
| PostgreSQL-to-MongoDB copy verification, builds and dependency audits | [GitHub Actions](https://github.com/Shivam6050/Backend-capstone-llm-metering/actions/workflows/ci.yml) |

A provider-backed OpenAI import and Stripe test-mode payment require credentials for the target accounts. See the README for steps to verify those flows.

## Historical PostgreSQL baseline

The PostgreSQL integration suite passed all 24 tests across seven files. Both production builds passed. A Chromium smoke check created a demo account, recorded simulated usage, confirmed cross-account access was rejected, and verified that the dashboard and CSV both showed the resulting event.
