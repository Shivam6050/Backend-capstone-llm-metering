// Versioned, additive MongoDB schema installation. Never drop collections or indexes here.
const { MongoClient } = require('mongodb');
require('dotenv').config();

const index = (key, unique = false, partialFilterExpression) => ({
  key: Object.fromEntries(key.split(' ').map((field) => [field, 1])),
  ...(unique && { unique }),
  ...(partialFilterExpression && { partialFilterExpression }),
});
const collections = {
  User: [index('email', true)],
  UserSubscription: [index('userId providerId')],
  Plan: [],
  Tenant: [index('email', true)],
  Subscription: [index('stripeSubscriptionId', true), index('tenantId')],
  UsageEvent: [index('tenantId createdAt')],
  IdempotencyRecord: [index('tenantId key', true)],
  ProcessedWebhookEvent: [],
  WorkSpace: [index('ownerId')],
  WorkSeat: [
    index('spaceId userId', true, { userId: { $type: 'string' } }),
    index('inviteHash', true, { inviteHash: { $type: 'string' } }),
    index('userId'),
  ],
  WorkEvent: [
    index('spaceId actorId source eventKey', true),
    index('spaceId time _id'),
    index('spaceId actorId time'),
  ],
  WorkCollector: [
    index('keyHash', true),
    index('spaceId userId', true),
    index('userId'),
  ],
  BrowserKey: [
    index('keyHash', true),
    index('spaceId userId', true),
    index('userId'),
  ],
  BrowserPrompt: [
    index('spaceId actorId eventId', true),
    index('spaceId time'),
  ],
  NativeSource: [index('spaceId provider', true)],
  NativeGrant: [
    index('tokenHash', true, { tokenHash: { $type: 'string' } }),
    index('spaceId'),
  ],
  RuntimeAttempt: [
    index('spaceId actorId source eventId', true),
    index('spaceId time'),
    index('spaceId actorId time'),
  ],
};
function connection() {
  const uri = process.env.MONGODB_URI;
  if (!uri || !/^mongodb(?:\+srv)?:\/\/[^/]+\/[^/?]+(?:\?|$)/.test(uri))
    throw Error('Set MONGODB_URI with an explicit application database name.');
  return new MongoClient(uri, { serverSelectionTimeoutMS: 12000 });
}
async function install(db) {
  const hello = await db.command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid')
    throw Error(
      'MongoDB must support transactions. Configure a replica set or Atlas cluster.',
    );
  for (const [name, indexes] of Object.entries(collections)) {
    try {
      await db.createCollection(name);
    } catch (e) {
      if (e.code !== 48) throw e;
    }
    if (indexes.length) await db.collection(name).createIndexes(indexes);
  }
}
async function ready(db) {
  await db
    .collection('_meter_schema')
    .updateOne({ _id: 'schema' }, { $set: { version: 1 } }, { upsert: true });
}
async function initialize() {
  const client = connection();
  try {
    const db = client.db();
    if (
      await db
        .collection('_meter_import')
        .findOne({ _id: 'postgres', state: 'copying' })
    )
      throw Error(
        'Complete the PostgreSQL import before starting the application.',
      );
    await install(db);
    for (const [_id, name, apiCallsLimit, tokensLimit, priceCents] of [
      ['Free', 'Free Plan', 1000, 100000, 0],
      ['Pro', 'Pro Plan', 50000, 10000000, 2900],
    ]) {
      await db
        .collection('Plan')
        .updateOne(
          { _id },
          {
            $setOnInsert: {
              name,
              apiCallsLimit,
              tokensLimit,
              priceCents,
              createdAt: new Date(),
            },
          },
          { upsert: true },
        );
    }
    await ready(db);
  } finally {
    await client.close();
  }
}
module.exports = { collections, connection, install, ready };
if (require.main === module)
  initialize().catch((e) => {
    console.error('MongoDB initialization failed:', e.codeName || e.name);
    process.exitCode = 1;
  });
