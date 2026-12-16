// Validate the production target without changing application data.
const { connection } = require('./mongo-schema.cjs');

function connectionFailure(error) {
  if (error.message === 'MONGODB_URI is missing in this environment.') {
    return error.message;
  }
  if (error.code === 18 || error.code === 8000) return 'Atlas rejected authentication. Check the database user and password.';
  if (error.code === 13) return 'The database user lacks permission to read the application database.';
  if (error.name === 'MongoParseError') return 'The saved MongoDB connection string has invalid syntax.';
  if (error.name === 'MongoServerSelectionError') return 'No MongoDB server was reachable. Check Atlas cluster availability, TLS and network access from Vercel.';
  if (['ENOTFOUND', 'ENODATA', 'ECONNREFUSED', 'ETIMEOUT'].includes(error.code)) return 'MongoDB DNS or network lookup failed (' + error.code + ').';
  return 'Check MongoDB connectivity and database user permissions.';
}

async function validateRelease() {
  let client;
  try {
    client = connection();
    const db = client.db();
    await db.command({ ping: 1 });
    const schema = await db.collection('_meter_schema').findOne({ _id: 'schema', version: 1 });
    const migration = await db.collection('_meter_import').findOne({ _id: 'postgres' });
    console.log('MongoDB production connection and metadata read succeeded.');
    if (!schema) return 'MongoDB schema has not been initialized. Complete the data copy before promotion.';
    const hasPostgres = ['DATABASE_URL', 'DIRECT_URL', 'POSTGRES_SOURCE_URL', 'MIGRATION_DATABASE_URL']
      .some(key => /^postgres(?:ql)?:/i.test(process.env[key] || ''));
    if ((migration || hasPostgres) && migration?.state !== 'verified') {
      return 'The PostgreSQL copy has not passed verification.';
    }
  } catch (error) {
    return connectionFailure(error);
  } finally {
    if (client) await client.close();
  }
}

// When release is blocked, determine whether Vercel can reach the legacy source.
// Do not emit driver messages, connection strings or account data to build logs.
async function checkSource() {
  const { Client } = require('pg');
  const checked = new Set();
  for (const key of ['POSTGRES_SOURCE_URL', 'DATABASE_URL', 'MIGRATION_DATABASE_URL', 'DIRECT_URL']) {
    const uri = process.env[key];
    if (!/^postgres(?:ql)?:\/\//i.test(uri || '') || checked.has(uri)) continue;
    checked.add(uri);
    let pg;
    try {
      pg = new Client({ connectionString: uri, connectionTimeoutMillis: 6000, query_timeout: 6000 });
      await pg.connect();
      await pg.query('BEGIN READ ONLY');
      console.log('Legacy PostgreSQL connection succeeded using ' + key + '.');
      try {
        await require('./production-copy.cjs').inspectSource(pg, uri);
      } catch (error) {
        console.warn(error.message.startsWith('Missing source tables:') ? error.message : 'Source table preflight failed.');
      }
      await pg.query('ROLLBACK');
      return;
    } catch {
      console.warn('Legacy PostgreSQL connection failed using ' + key + '.');
    } finally {
      if (pg) await pg.end().catch(() => {});
    }
  }
  if (!checked.size) console.warn('No PostgreSQL source URI was configured for this build.');
}

if (process.env.VERCEL_ENV === 'production') {
  (async () => {
    const problem = await validateRelease();
    if (problem) {
      console.error('MongoDB release check failed. ' + problem);
      process.exitCode = 1;
      await checkSource();
    }
  })().catch(() => { console.error('Production release check could not complete.'); process.exitCode = 1; });
}
