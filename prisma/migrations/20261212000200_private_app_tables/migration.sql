-- Supabase browser roles do not participate in the app's server-side JWT
-- membership checks. Only the backend database connection should access these
-- tables. Leave standalone PostgreSQL installations' role model alone.
DO $$
DECLARE
  relation_name text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    FOREACH relation_name IN ARRAY ARRAY[
      'User', 'UserSubscription', 'Plan', 'Tenant', 'Subscription', 'UsageEvent',
      'IdempotencyRecord', 'ProcessedWebhookEvent', 'WorkSpace', 'WorkSeat',
      'WorkEvent', 'WorkCollector', '_prisma_migrations'
    ] LOOP
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', current_schema(), relation_name);
      EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC, anon, authenticated', current_schema(), relation_name);
    END LOOP;
  END IF;
END $$;
