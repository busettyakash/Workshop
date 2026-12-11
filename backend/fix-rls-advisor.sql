-- Fix the InsForge Backend Advisor RLS warnings.
-- Run this once in the InsForge SQL editor (Production deployment).
--
-- 1. Rebuild every user_isolation_policy with each auth/current_setting call
--    wrapped in a scalar subquery. Postgres then evaluates it one time per
--    query, not one time per row.
-- 2. Add the missing user_id indexes for the RLS check.
--
-- Nothing here changes which rows a user can read. Only the speed changes.

DO $fix$
DECLARE
  t text;
  has_uid boolean;
  cols text[];
  expr text;
  cur_user constant text := '(select current_setting(''app.current_user_id'', true))';
  bypass   constant text := '(select current_setting(''app.bypass_rls'', true))';
  uid      constant text := '(select auth.uid())::text';
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'auth' AND p.proname = 'uid'
  ) INTO has_uid;

  FOREACH t IN ARRAY ARRAY[
    'bill_items', 'shop_profiles', 'bill_templates', 'workspace_members',
    'products', 'product_price_history', 'product_stock_history',
    'import_stock', 'import_stock_payments', 'people', 'bills',
    'notifications', 'workflows', 'workflow_runs', 'chat_sessions',
    'notes', 'emails', 'uoms', 'quotes'
  ] LOOP
    SELECT array_agg(column_name) INTO cols
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = t
      AND column_name IN ('user_id', 'workspace_owner_id', 'bill_id');

    IF cols IS NOT NULL AND 'user_id' = ANY (cols) THEN
      expr := CASE WHEN has_uid
        THEN uid || ' = user_id::text OR user_id::text = ' || cur_user || ' OR ' || bypass || ' = ''on'''
        ELSE 'user_id::text = ' || cur_user || ' OR ' || bypass || ' = ''on'''
      END;
    ELSIF cols IS NOT NULL AND 'workspace_owner_id' = ANY (cols) THEN
      expr := CASE WHEN has_uid
        THEN uid || ' = workspace_owner_id::text OR workspace_owner_id::text = ' || cur_user || ' OR ' || bypass || ' = ''on'''
        ELSE 'workspace_owner_id::text = ' || cur_user || ' OR ' || bypass || ' = ''on'''
      END;
    ELSIF cols IS NOT NULL AND 'bill_id' = ANY (cols) THEN
      expr := CASE WHEN has_uid
        THEN 'EXISTS (SELECT 1 FROM bills WHERE bills.id = ' || t || '.bill_id AND (bills.user_id::text = ' || uid || ' OR bills.user_id::text = ' || cur_user || ')) OR ' || bypass || ' = ''on'''
        ELSE 'EXISTS (SELECT 1 FROM bills WHERE bills.id = ' || t || '.bill_id AND bills.user_id::text = ' || cur_user || ') OR ' || bypass || ' = ''on'''
      END;
    ELSE
      expr := CASE WHEN has_uid
        THEN uid || ' IS NOT NULL OR ' || cur_user || ' IS NOT NULL OR ' || bypass || ' = ''on'''
        ELSE cur_user || ' IS NOT NULL OR ' || bypass || ' = ''on'''
      END;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS user_isolation_policy ON public.%I', t);
    EXECUTE format('CREATE POLICY user_isolation_policy ON public.%I FOR ALL USING (%s)', t, expr);
    RAISE NOTICE 'policy rebuilt: %', t;
  END LOOP;
END
$fix$;

-- RLS checks filter on user_id. Add the missing indexes.
CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_id ON public.workflow_runs (user_id);
CREATE INDEX IF NOT EXISTS idx_emails_user_id ON public.emails (user_id);
CREATE INDEX IF NOT EXISTS idx_uoms_user_id ON public.uoms (user_id);

ANALYZE;
