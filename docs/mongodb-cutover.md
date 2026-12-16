# Switching LLM Meter to MongoDB

The Express API, authentication model, dashboard and connectors retain their existing interfaces. Account IDs and foreign keys remain strings. The importer copies password hashes, encrypted provider credentials, outstanding OAuth grants, idempotency receipts and UTC timestamps unchanged. Device-only browser history remains in IndexedDB.

## Prepare and rehearse

1. Create a new database on a MongoDB 7+ replica set or Atlas cluster. Provide a server-only user with read/write and index creation access to that database. Set the sensitive variable MONGODB_URI. A cluster-only URI selects the dedicated llm_meter database. Include a database name in the URI to select another destination. Permit access from your deployment and migration runner. Keep JWT_SECRET, ENCRYPTION_KEY and the existing DATABASE_URL.
2. Take a PostgreSQL backup. Rehearse using a restored snapshot and a separate empty MongoDB database. From a trusted runner with both connections, install dependencies with npm ci. Supply POSTGRES_SOURCE_URL as a read-only connection to the PostgreSQL application schema. Use your secret manager for both URLs.
3. Run `npm run db:copy-postgres`, then `npm run db:verify-copy`. The importer streams a consistent snapshot in batches and compares every document and collection count. Each verification clears the previous release approval until it succeeds. Conflicting values or unexpected records block promotion. Retry an interrupted copy against the same frozen source and destination. Use a fresh destination if the source has changed. Run the copy before db:migrate so the target starts empty.
4. Set MONGODB_URI on a preview with the rehearsal database. Test sign-in with an existing account, a workspace report, a collector retry and a usage export. Verify an encrypted provider connection using the existing encryption key. Reset any test-only credentials before sharing a preview.

## Production

Schedule a short write pause. Stop incoming mutations at the deployment edge and pause collectors and background writers; allow in-flight requests to finish. Copy and verify again into a **fresh production destination**. Run `npm run db:migrate` to ensure indexes and baseline plans. Vercel production builds check the destination's readiness and verified-import marker when the original PostgreSQL DATABASE_URL is present. Promote the MongoDB build, check the same smoke tests, then resume traffic. Stripe and collector retries should reuse their original identifiers.

Keep the original PostgreSQL database and deployment. Before reopening writes, rollback consists of restoring traffic to the previous deployment. After MongoDB accepts new writes, pause traffic and reconcile those changes before switching back. The copy utility is one-way.

For a new installation with no data to move, set MONGODB_URI and run `npm run db:migrate`. This installs explicit indexes including partial unique indexes for optional keys. Use this command for schema setup; Prisma db push does not represent those partial indexes.
