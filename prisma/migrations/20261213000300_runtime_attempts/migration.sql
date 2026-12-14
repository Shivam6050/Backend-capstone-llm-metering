-- CreateTable
CREATE TABLE "RuntimeAttempt" (
    "spaceId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "turnId" TEXT,
    "time" TIMESTAMP(3) NOT NULL,
    "person" TEXT NOT NULL,
    "team" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "input" INTEGER,
    "output" INTEGER,
    "cacheRead" INTEGER,
    "cacheWrite" INTEGER,
    "reasoning" INTEGER,
    "apiUsdMicros" INTEGER,

    CONSTRAINT "RuntimeAttempt_pkey" PRIMARY KEY ("spaceId","actorId","source","eventId")
);

-- CreateIndex
CREATE INDEX "RuntimeAttempt_spaceId_time_idx" ON "RuntimeAttempt"("spaceId", "time");

-- CreateIndex
CREATE INDEX "RuntimeAttempt_spaceId_actorId_time_idx" ON "RuntimeAttempt"("spaceId", "actorId", "time");

-- AddForeignKey
ALTER TABLE "RuntimeAttempt" ADD CONSTRAINT "RuntimeAttempt_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    ALTER TABLE "RuntimeAttempt" ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON "RuntimeAttempt" FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
