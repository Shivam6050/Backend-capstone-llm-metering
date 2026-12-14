// Preview builds can compile without any database credentials.
if (process.env.VERCEL_ENV === 'production') {
  const { connection } = require('./mongo-schema.cjs');
  (async () => {
    const client = connection();
    try {
      const db = client.db();
      if (
        !(await db
          .collection('_meter_schema')
          .findOne({ _id: 'schema', version: 1 }))
      )
        throw Error('Initialize MongoDB before promoting this build.');
      const migration = await db
        .collection('_meter_import')
        .findOne({ _id: 'postgres' });
      const requiresMigration =
        migration || /^postgres(?:ql)?:/.test(process.env.DATABASE_URL || '');
      if (requiresMigration && migration?.state !== 'verified')
        throw Error(
          'Verify the PostgreSQL data copy before promoting this build.',
        );
    } finally {
      await client.close();
    }
  })().catch(() => {
    console.error(
      'MongoDB release check failed. Check connectivity, schema setup and data verification.',
    );
    process.exitCode = 1;
  });
}
