-- CreateTable
CREATE TABLE "NativeSource" (
    "spaceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "encryptedKey" TEXT NOT NULL,

    CONSTRAINT "NativeSource_pkey" PRIMARY KEY ("spaceId","provider")
);

-- CreateTable
CREATE TABLE "NativeGrant" (
    "codeHash" TEXT NOT NULL,
    "tokenHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "spaceId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "callback" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,

    CONSTRAINT "NativeGrant_pkey" PRIMARY KEY ("codeHash")
);

-- CreateIndex
CREATE UNIQUE INDEX "NativeGrant_tokenHash_key" ON "NativeGrant"("tokenHash");

-- CreateIndex
CREATE INDEX "NativeGrant_spaceId_idx" ON "NativeGrant"("spaceId");

-- AddForeignKey
ALTER TABLE "NativeSource" ADD CONSTRAINT "NativeSource_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NativeGrant" ADD CONSTRAINT "NativeGrant_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    ALTER TABLE "NativeSource" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "NativeGrant" ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON "NativeSource", "NativeGrant" FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
