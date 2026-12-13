-- CreateTable
CREATE TABLE "BrowserKey" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,

    CONSTRAINT "BrowserKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrowserPrompt" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "person" TEXT NOT NULL,
    "team" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "characters" INTEGER NOT NULL,
    "time" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrowserPrompt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BrowserKey_keyHash_key" ON "BrowserKey"("keyHash");

-- CreateIndex
CREATE UNIQUE INDEX "BrowserKey_spaceId_userId_key" ON "BrowserKey"("spaceId", "userId");

-- CreateIndex
CREATE INDEX "BrowserPrompt_spaceId_time_idx" ON "BrowserPrompt"("spaceId", "time");

-- CreateIndex
CREATE UNIQUE INDEX "BrowserPrompt_spaceId_actorId_eventId_key" ON "BrowserPrompt"("spaceId", "actorId", "eventId");

-- AddForeignKey
ALTER TABLE "BrowserKey" ADD CONSTRAINT "BrowserKey_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserKey" ADD CONSTRAINT "BrowserKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserPrompt" ADD CONSTRAINT "BrowserPrompt_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    ALTER TABLE "BrowserKey" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "BrowserPrompt" ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON "BrowserKey", "BrowserPrompt" FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
