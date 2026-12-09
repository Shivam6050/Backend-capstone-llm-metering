ALTER TABLE "UsageEvent"
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'legacy',
ADD COLUMN "model" TEXT,
ADD COLUMN "pricingVersion" TEXT,
ADD COLUMN "providerRequestId" TEXT;

INSERT INTO "Plan" ("id", "name", "apiCallsLimit", "tokensLimit", "priceCents")
VALUES ('Free', 'Free Plan', 1000, 100000, 0),
       ('Pro', 'Pro Plan', 50000, 10000000, 2900)
ON CONFLICT ("id") DO NOTHING;
