// Run during a write freeze. Source is a read-only, repeatable-read snapshot.
const { Client, types } = require('pg');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const {
  collections,
  connection,
  install,
  ready,
} = require('./mongo-schema.cjs');
types.setTypeParser(1114, (stamp) => new Date(stamp.replace(' ', 'T') + 'Z'));
const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
function convert(name, row) {
  const { id, ...fields } = row;
  if (name === 'Tenant') fields.meterRevision = 0;
  if (name === 'NativeGrant') {
    const { codeHash, ...grant } = fields;
    return { _id: codeHash, ...grant };
  }
  const identity =
    name === 'RuntimeAttempt'
      ? [row.spaceId, row.actorId, row.source, row.eventId]
      : name === 'NativeSource'
        ? [row.spaceId, row.provider]
        : null;
  return { _id: identity ? hash(identity) : id, ...fields };
}
async function transfer() {
  const source = process.env.POSTGRES_SOURCE_URL;
  if (!source) throw Error('Missing POSTGRES_SOURCE_URL');
  const verifyOnly = process.argv.includes('--verify-only');
  const mongo = connection(),
    pg = new Client({ connectionString: source });
  try {
    await pg.connect();
    await pg.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const requestedSchema = new URL(source).searchParams.get('schema');
    if (requestedSchema) {
      await pg.query(
        "SELECT set_config('search_path', quote_ident($1), true)",
        [requestedSchema],
      );
    }
    const identity = (
      await pg.query(
        'SELECT current_database() AS name,current_schema() AS schema',
      )
    ).rows[0];
    const db = mongo.db(),
      manifest = db.collection('_meter_import');
    const fingerprint = hash([
      new URL(source).hostname,
      identity.name,
      identity.schema,
    ]);
    const marker = await manifest.findOne({ _id: 'postgres' });
    if (marker && marker.source !== fingerprint)
      throw Error('Destination belongs to another source');
    if (!marker) {
      if (verifyOnly) throw Error('No prior migration found');
      for (const name of Object.keys(collections))
        if (await db.collection(name).findOne({}, { projection: { _id: 1 } }))
          throw Error('Destination must be an empty application database');
      await manifest.insertOne({
        _id: 'postgres',
        state: 'copying',
        source: fingerprint,
      });
    }
    // Invalidate any earlier approval before a repeat copy or verification.
    await manifest.updateOne(
      { _id: 'postgres', source: fingerprint },
      { $set: { state: 'copying' }, $unset: { verifiedAt: '' } },
    );
    if (!verifyOnly) await install(db);
    for (const name of Object.keys(collections)) {
      // Table identifiers come exclusively from the versioned schema above.
      await pg.query(
        'DECLARE meter_rows NO SCROLL CURSOR FOR SELECT * FROM "' + name + '"',
      );
      const target = db.collection(name);
      let count = 0;
      for (;;) {
        const { rows } = await pg.query('FETCH FORWARD 500 FROM meter_rows');
        if (!rows.length) break;
        const docs = rows.map((row) => convert(name, row));
        if (!verifyOnly)
          await target.bulkWrite(
            docs.map((doc) => ({
              updateOne: {
                filter: { _id: doc._id },
                update: { $setOnInsert: doc },
                upsert: true,
              },
            })),
            { ordered: true },
          );
        const found = new Map(
          (
            await target
              .find({ _id: { $in: docs.map((d) => d._id) } })
              .toArray()
          ).map((d) => [d._id, d]),
        );
        if (docs.some((doc) => !isDeepStrictEqual(found.get(doc._id), doc)))
          throw Error(name + ' content mismatch');
        count += docs.length;
      }
      await pg.query('CLOSE meter_rows');
      if ((await target.countDocuments({})) !== count)
        throw Error(name + ' row count mismatch');
      console.log(name + ': ' + count + ' records verified');
    }
    await pg.query('COMMIT');
    if (!verifyOnly) await ready(db);
    await manifest.updateOne(
      { _id: 'postgres' },
      { $set: { state: 'verified', verifiedAt: new Date() } },
    );
  } finally {
    await Promise.allSettled([pg.end(), mongo.close()]);
  }
}
transfer().catch((e) => {
  // Driver error strings can contain credentials or record values.
  console.error(
    'Copy stopped:',
    /^(Missing POSTGRES_SOURCE_URL|Destination |No prior migration|[A-Za-z]+ (content|row count) mismatch)/.test(
      e.message,
    )
      ? e.message
      : e.codeName || e.code || e.name,
  );
  process.exitCode = 1;
});
