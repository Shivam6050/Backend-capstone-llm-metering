// Check independent, known values through the application's Prisma mappings.
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');

async function check() {
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'owner@fixture.example' },
      include: {
        ownedSpaces: {
          include: {
            nativeSources: true,
            seats: true,
            nativeGrants: true,
            runtimeAttempts: true,
          },
        },
      },
    });
    assert.equal(user.id, 'legacy-owner');
    assert.equal(user.passwordHash, 'fixture-hash');
    const [space] = user.ownedSpaces;
    assert.equal(space.id, 'legacy-space');
    assert.equal(space.nativeSources[0].encryptedKey, 'opaque-ciphertext');
    assert.deepEqual(
      space.seats.map((s) => s.inviteHash),
      [null, null],
    );
    assert.deepEqual(space.nativeGrants.map((g) => g.codeHash).sort(), [
      'code-1',
      'code-2',
    ]);
    const [attempt] = space.runtimeAttempts;
    assert.equal(attempt.time.toISOString(), '2026-12-12T12:30:00.000Z');
    assert.equal(attempt.input, 17);
    assert.equal(attempt.output, 4);
    assert.equal(attempt.apiUsdMicros, null);
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: user.id },
      include: { usageEvents: true, idempotencyRecords: true, plan: true },
    });
    assert.equal(tenant.plan.id, 'Free');
    assert.equal(tenant.meterRevision, 0);
    assert.equal(tenant.usageEvents[0].costMicroCents, 317);
    assert.deepEqual(JSON.parse(tenant.idempotencyRecords[0].responseBody), {
      totalTokens: 21,
    });
  } finally {
    await prisma.$disconnect();
  }
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
