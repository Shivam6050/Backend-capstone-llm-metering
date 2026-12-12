-- CreateTable
CREATE TABLE "WorkSpace" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "personal" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "WorkSpace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkSeat" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "userId" TEXT,
    "inviteHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkSeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkEvent" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "person" TEXT NOT NULL,
    "team" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "time" TIMESTAMP(3) NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "input" INTEGER NOT NULL,
    "output" INTEGER NOT NULL,
    "cached" INTEGER NOT NULL,
    "usd" DOUBLE PRECISION,
    "signal" TEXT NOT NULL,

    CONSTRAINT "WorkEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkCollector" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,

    CONSTRAINT "WorkCollector_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkSpace_ownerId_idx" ON "WorkSpace"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkSeat_inviteHash_key" ON "WorkSeat"("inviteHash");

-- CreateIndex
CREATE INDEX "WorkSeat_userId_idx" ON "WorkSeat"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkSeat_spaceId_userId_key" ON "WorkSeat"("spaceId", "userId");

-- CreateIndex
CREATE INDEX "WorkEvent_spaceId_time_id_idx" ON "WorkEvent"("spaceId", "time", "id");

-- CreateIndex
CREATE INDEX "WorkEvent_spaceId_actorId_time_idx" ON "WorkEvent"("spaceId", "actorId", "time");

-- CreateIndex
CREATE UNIQUE INDEX "WorkEvent_spaceId_actorId_source_eventKey_key" ON "WorkEvent"("spaceId", "actorId", "source", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "WorkCollector_keyHash_key" ON "WorkCollector"("keyHash");

-- CreateIndex
CREATE UNIQUE INDEX "WorkCollector_spaceId_userId_key" ON "WorkCollector"("spaceId", "userId");

-- AddForeignKey
ALTER TABLE "WorkSpace" ADD CONSTRAINT "WorkSpace_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkSeat" ADD CONSTRAINT "WorkSeat_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkSeat" ADD CONSTRAINT "WorkSeat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkEvent" ADD CONSTRAINT "WorkEvent_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCollector" ADD CONSTRAINT "WorkCollector_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WorkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCollector" ADD CONSTRAINT "WorkCollector_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
