// Run once from the production build after the project's maintenance rule is live.
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { collections, connection } = require('./mongo-schema.cjs');

const names = Object.keys(collections);

async function inspectSource(pg, source) {
  const schema = new URL(source).searchParams.get('schema');
  if (schema) await pg.query("SELECT set_config('search_path', quote_ident($1), true)", [schema]);
  const { rows } = await pg.query(
    'SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(quote_ident(name)) IS NULL',
    [names]
  );
  if (rows.length) throw Error('Missing source tables: ' + rows.map(row => row.name).join(', '));
  console.log('Confirmed all ' + names.length + ' source tables are present.');
}

async function confirmMaintenance() {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) throw Error('Missing production domain.');
  const response = await fetch('https://' + domain + '/api/v1/workspaces/status', {
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000)
  });
  if (response.status !== 403 || !response.headers.has('x-vercel-id')) {
    throw Error('Maintenance rule is not confirmed on the production API.');
  }
}

async function run() {
  if (process.env.VERCEL_ENV !== 'production') throw Error('Production environment required.');
  const source = process.env.POSTGRES_SOURCE_URL || process.env.DATABASE_URL;
  if (!/^postgres(?:ql)?:\/\//i.test(source || '')) throw Error('Missing PostgreSQL source.');
  await confirmMaintenance();
  const mongo = connection();
  const pg = new Client({ connectionString: source, connectionTimeoutMillis: 7000 });
  let copying = false;
  const db = mongo.db();
  try {
    const marker = await db.collection('_meter_import').findOne({ _id: 'postgres' });
    if (marker?.state === 'verified') throw Error('Target is already verified; use the normal release command.');
    await pg.connect();
    await pg.query('BEGIN');
    await pg.query("SET LOCAL lock_timeout = '5s'");
    await pg.query("SET LOCAL idle_in_transaction_session_timeout = '150s'");
    await inspectSource(pg, source);
    // SHARE permits other readers and drains existing writers before the snapshots.
    await pg.query('LOCK TABLE ' + names.map(name => '"' + name + '"').join(', ') + ' IN SHARE MODE');
    copying = true;
    const env = { ...process.env, POSTGRES_SOURCE_URL: source };
    for (const args of [['scripts/copy-postgres.cjs'], ['scripts/copy-postgres.cjs', '--verify-only']]) {
      execFileSync(process.execPath, args, { env, stdio: 'inherit', timeout: 60000 });
    }
    await confirmMaintenance();
    await pg.query('SELECT 1'); // The independent lock session must still be alive.
    execFileSync(process.execPath, ['scripts/mongo-schema.cjs'], { env, stdio: 'inherit', timeout: 15000 });
    await pg.query('COMMIT');
    copying = false;
    console.log('Production copy and independent read-back completed under the write pause.');
  } catch (error) {
    if (copying) {
      await db.collection('_meter_import').updateOne(
        { _id: 'postgres' }, { $set: { state: 'copying' }, $unset: { verifiedAt: '' } }
      );
    }
    throw error;
  } finally {
    await Promise.allSettled([pg.end(), mongo.close()]);
  }
}
module.exports = { inspectSource };
if (require.main === module) run().catch(error => {
  const safe = /^(Missing source tables: |Missing production domain\.|Maintenance rule is not confirmed|Target is already verified|Production environment required|Missing PostgreSQL source)/;
  console.error('Production copy stopped.', safe.test(error.message) ? error.message : error.code || error.name);
  process.exitCode = 1;
});
