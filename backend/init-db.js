import fs from 'node:fs';
import dotenv from 'dotenv';

dotenv.config();
if (process.env.SKIP_ENV_LOCAL !== '1' && fs.existsSync('.env.local')) {
  dotenv.config({ path: '.env.local', override: true });
}

import pg from 'pg';

const { Pool } = pg;

const normalizeConnectionString = (urlStr) => {
  if (!urlStr) return urlStr;
  try {
    const parsed = new URL(urlStr);
    const sslMode = parsed.searchParams.get('sslmode');
    if (sslMode !== 'verify-full') {
      parsed.searchParams.delete('sslmode');
    }
    return parsed.toString();
  } catch {
    return urlStr;
  }
};

const dbUrl = normalizeConnectionString(process.env.DATABASE_URL);
const sslConfig = process.env.DB_SSL_REJECT_UNAUTHORIZED === 'false'
  ? { rejectUnauthorized: false }
  : process.env.DB_SSL_CA
    ? { rejectUnauthorized: true, ca: process.env.DB_SSL_CA }
    : { rejectUnauthorized: true };

const pool = new Pool({
  connectionString: dbUrl,
  ssl: sslConfig,
});

async function createTables() {
  console.log('Connecting to InsForge Database to initialize tables...');

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS shop_profiles (
        user_id UUID PRIMARY KEY,
        shop_name VARCHAR(255),
        phone VARCHAR(50),
        gstin VARCHAR(20),
        email VARCHAR(255) UNIQUE,
        created_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS gstin VARCHAR(20);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS password TEXT;
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS first_name VARCHAR(100);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS last_name VARCHAR(100);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS address TEXT;
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS workspace_handle VARCHAR(100);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS billing_country VARCHAR(100);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS referral_source VARCHAR(100);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS usage_type VARCHAR(100);
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS logo_url TEXT;
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS billing_preferences JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE shop_profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;

      CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        sku VARCHAR(100),
        category VARCHAR(100),
        price DECIMAL(10, 2) NOT NULL,
        stock INT DEFAULT 0,
        unit VARCHAR(50) DEFAULT 'pcs',
        status VARCHAR(50) DEFAULT 'active',
        description TEXT,
        package_quantity NUMERIC DEFAULT 1,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE products ADD COLUMN IF NOT EXISTS unit VARCHAR(50) DEFAULT 'pcs';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS unit_name VARCHAR(100);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS user_id TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS package_quantity NUMERIC DEFAULT 1;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS loose_kg NUMERIC(10, 2) DEFAULT 0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS official_hsn VARCHAR(50);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS next_restock_time TEXT DEFAULT 'TBD';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_price DECIMAL(10, 2);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_price_date DATE DEFAULT CURRENT_DATE;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS price_covers DECIMAL(10, 2);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);

      CREATE TABLE IF NOT EXISTS product_price_history (
        id SERIAL PRIMARY KEY,
        product_id INT NOT NULL,
        user_id TEXT NOT NULL,
        old_price NUMERIC(10, 2),
        new_price NUMERIC(10, 2) NOT NULL,
        effective_date DATE DEFAULT CURRENT_DATE,
        notes TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS product_stock_history (
        id SERIAL PRIMARY KEY,
        product_id INT NOT NULL,
        user_id TEXT NOT NULL,
        change_type TEXT NOT NULL,
        qty_change NUMERIC(10, 2) NOT NULL,
        stock_before NUMERIC(10, 2),
        stock_after NUMERIC(10, 2),
        loose_kg_after NUMERIC(10, 2),
        source TEXT,
        source_ref TEXT,
        notes TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE product_stock_history ADD COLUMN IF NOT EXISTS loose_kg_after NUMERIC(10, 2);

      CREATE TABLE IF NOT EXISTS import_stock (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        sku VARCHAR(100),
        category VARCHAR(100),
        price DECIMAL(10, 2),
        stock INT DEFAULT 0,
        unit VARCHAR(50) DEFAULT 'pcs',
        status VARCHAR(50) DEFAULT 'pending',
        description TEXT,
        package_quantity NUMERIC DEFAULT 1,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS unit VARCHAR(50) DEFAULT 'pcs';
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS unit_name VARCHAR(100);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS user_id TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS package_quantity NUMERIC DEFAULT 1;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS loose_kg NUMERIC(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS official_hsn VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_name TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_phone TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_city TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buyer_state TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS buying_price DECIMAL(10, 2);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS updated_price DECIMAL(10, 2);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS updated_price_date DATE DEFAULT CURRENT_DATE;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS price_covers DECIMAL(10, 2);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS note TEXT;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS add_stock_qty NUMERIC;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS paid_amount DECIMAL(10, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS supplier_gstin VARCHAR(20);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS supplier_invoice_no VARCHAR(50);
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS supplier_invoice_date DATE;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2) DEFAULT 0;
      ALTER TABLE import_stock ADD COLUMN IF NOT EXISTS itc_eligible BOOLEAN DEFAULT true;

      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'bag_weight'
        ) THEN
          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'package_quantity'
          ) THEN
            ALTER TABLE products RENAME COLUMN bag_weight TO package_quantity;
          ELSE
            UPDATE products SET package_quantity = COALESCE(package_quantity, bag_weight, 1);
            ALTER TABLE products DROP COLUMN bag_weight;
          END IF;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'import_stock' AND column_name = 'bag_weight'
        ) THEN
          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'import_stock' AND column_name = 'package_quantity'
          ) THEN
            ALTER TABLE import_stock RENAME COLUMN bag_weight TO package_quantity;
          ELSE
            UPDATE import_stock SET package_quantity = COALESCE(package_quantity, bag_weight, 1);
            ALTER TABLE import_stock DROP COLUMN bag_weight;
          END IF;
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS people (
        id           SERIAL PRIMARY KEY,
        name         TEXT NOT NULL,
        email        TEXT,
        phone        TEXT,
        persona      TEXT DEFAULT 'Lead',
        status       TEXT DEFAULT 'active',
        notes        TEXT,
        user_id      TEXT,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        updated_at   TIMESTAMPTZ DEFAULT NOW()
      );

      ALTER TABLE people ADD COLUMN IF NOT EXISTS company TEXT;
      ALTER TABLE people ADD COLUMN IF NOT EXISTS company_name TEXT;
      ALTER TABLE people ADD COLUMN IF NOT EXISTS address TEXT;
      ALTER TABLE people ADD COLUMN IF NOT EXISTS gstin TEXT;
      ALTER TABLE people ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
      ALTER TABLE people ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
      ALTER TABLE people ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);


      CREATE TABLE IF NOT EXISTS bills (
        id SERIAL PRIMARY KEY,
        customer_id INT REFERENCES people(id) ON DELETE SET NULL,
        items JSONB,
        amount DECIMAL(10, 2) NOT NULL,
        discount DECIMAL(10, 2) DEFAULT 0,
        status VARCHAR(50) DEFAULT 'unpaid',
        due_date DATE,
        notes TEXT,
        paid_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE bills ADD COLUMN IF NOT EXISTS discount DECIMAL(10, 2) DEFAULT 0;
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) DEFAULT 0;
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS template_fields JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS user_id TEXT;
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS bill_number VARCHAR(50);
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS order_number VARCHAR(50);
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
      ALTER TABLE bills ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);

      CREATE TABLE IF NOT EXISTS workflows (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        name VARCHAR(255) NOT NULL,
        is_live BOOLEAN DEFAULT true,
        nodes JSONB NOT NULL,
        is_starred BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE workflows ADD COLUMN IF NOT EXISTS is_starred BOOLEAN DEFAULT false;

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id SERIAL PRIMARY KEY,
        workflow_id INT REFERENCES workflows(id) ON DELETE CASCADE,
        user_id UUID NOT NULL,
        status VARCHAR(50) DEFAULT 'Executing',
        duration VARCHAR(50),
        test_company VARCHAR(255),
        test_value DECIMAL(12, 2),
        current_step INT DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE workflow_runs SET (
        autovacuum_vacuum_scale_factor = 0.05,
        autovacuum_analyze_scale_factor = 0.02
      );

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id SERIAL PRIMARY KEY,
        user_id UUID NOT NULL,
        conversation_id VARCHAR(100) UNIQUE,
        title VARCHAR(255),
        messages JSONB DEFAULT '[]'::jsonb,
        last_message TEXT,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON chat_sessions(user_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS quotes (
        id SERIAL PRIMARY KEY,
        quote_number VARCHAR(50) NOT NULL,
        customer_name VARCHAR(255) NOT NULL,
        customer_phone VARCHAR(50),
        customer_email VARCHAR(255),
        total_amount NUMERIC(10, 2) DEFAULT 0,
        tax_amount NUMERIC(10, 2) DEFAULT 0,
        status VARCHAR(50) DEFAULT 'Draft',
        issue_date DATE DEFAULT CURRENT_DATE,
        valid_until DATE DEFAULT (CURRENT_DATE + INTERVAL '30 days'),
        notes TEXT,
        line_items JSONB DEFAULT '[]'::jsonb,
        user_id TEXT,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS shop_name VARCHAR(255) DEFAULT 'Workshop Store';
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_company VARCHAR(255);
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_address TEXT;
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS customer_gstin TEXT;
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS template_fields JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2);
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS order_number VARCHAR(50);
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(255);
      ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(50);

      CREATE TABLE IF NOT EXISTS quote_pdf_cache (
        quote_id INT PRIMARY KEY,
        user_id TEXT NOT NULL,
        pdf_base64 TEXT NOT NULL,
        filename TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS bill_items (
        id SERIAL PRIMARY KEY,
        bill_id INT,
        product_id INT,
        product_name TEXT,
        quantity NUMERIC(10,2),
        price NUMERIC(10,2),
        line_total NUMERIC(10,2),
        created_at TIMESTAMP DEFAULT NOW()
      );
      ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(16);
      ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) DEFAULT 0;
      ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS taxable_value NUMERIC(12, 2) DEFAULT 0;
      ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS uqc VARCHAR(10);

      CREATE TABLE IF NOT EXISTS notes (
        id               SERIAL PRIMARY KEY,
        title            TEXT NOT NULL,
        body             TEXT DEFAULT '',
        attachment_name  TEXT,
        attachment_data  TEXT,
        user_id          TEXT NOT NULL,
        created_at       TIMESTAMPTZ DEFAULT NOW(),
        updated_at       TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS emails (
        id               SERIAL PRIMARY KEY,
        from_name        TEXT NOT NULL,
        from_email       TEXT NOT NULL,
        to_email         TEXT,
        subject          TEXT NOT NULL,
        body             TEXT DEFAULT '',
        preview          TEXT DEFAULT '',
        is_read          BOOLEAN DEFAULT false,
        starred          BOOLEAN DEFAULT false,
        direction        TEXT DEFAULT 'inbox',
        attachment_name  TEXT,
        attachment_data  TEXT,
        user_id          TEXT NOT NULL,
        created_at       TIMESTAMPTZ DEFAULT NOW(),
        updated_at       TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS bill_templates (
        id          SERIAL PRIMARY KEY,
        user_id     TEXT NOT NULL,
        name        VARCHAR(255) NOT NULL,
        html        TEXT NOT NULL,
        is_default  BOOLEAN DEFAULT false,
        created_at  TIMESTAMPTZ DEFAULT NOW(),
        updated_at  TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS workspace_members (
        id SERIAL PRIMARY KEY,
        workspace_owner_id TEXT NOT NULL,
        member_email TEXT NOT NULL,
        role TEXT DEFAULT 'Member',
        permissions JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP DEFAULT NOW(),
        UNIQUE (workspace_owner_id, member_email)
      );

      -- Emails that were removed from a workspace. These accounts cannot sign in.
      CREATE TABLE IF NOT EXISTS removed_members (
        email      TEXT PRIMARY KEY,
        removed_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS import_stock_payments (
        id SERIAL PRIMARY KEY,
        import_stock_id INT NOT NULL,
        user_id TEXT NOT NULL,
        amount DECIMAL(10, 2) NOT NULL,
        payment_mode VARCHAR(50) NOT NULL,
        payment_method VARCHAR(50),
        payment_date DATE,
        note TEXT,
        notes TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS user_id TEXT;
      ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
      ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50);
      ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS payment_date DATE;
      ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS note TEXT;
      ALTER TABLE import_stock_payments ADD COLUMN IF NOT EXISTS notes TEXT;

      CREATE TABLE IF NOT EXISTS uoms (
        id SERIAL PRIMARY KEY,
        user_id UUID,
        code VARCHAR(50) NOT NULL,
        name VARCHAR(100) NOT NULL,
        category VARCHAR(50) DEFAULT 'Count',
        is_bulk BOOLEAN DEFAULT false,
        presets TEXT DEFAULT '1',
        status VARCHAR(20) DEFAULT 'Active',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );

      ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT '{}'::jsonb;

      CREATE TABLE IF NOT EXISTS workflow_outbox (
        id SERIAL PRIMARY KEY,
        dedup_key VARCHAR(180) UNIQUE NOT NULL,
        event_type VARCHAR(64) NOT NULL,
        user_id TEXT NOT NULL,
        quote_id INT,
        run_id INT,
        payload JSONB NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'pending',
        attempts INT NOT NULL DEFAULT 0,
        max_attempts INT NOT NULL DEFAULT 5,
        last_error TEXT,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        locked_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_outbox_pending ON workflow_outbox (status, next_attempt_at);
    `);
    console.log('All database tables created successfully!');

    // Keep removed member records inaccessible through PostgREST.
    await pool.query(`
        DO $$
        BEGIN
          IF to_regclass('public.removed_members') IS NOT NULL THEN
            ALTER TABLE public.removed_members ENABLE ROW LEVEL SECURITY;
            ALTER TABLE public.removed_members FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS removed_members_backend_policy ON public.removed_members;
            CREATE POLICY removed_members_backend_policy ON public.removed_members
              FOR ALL
              USING ((select current_setting('app.bypass_rls', true)) = 'on')
              WITH CHECK ((select current_setting('app.bypass_rls', true)) = 'on');
          END IF;
        END $$;
      `);

    // Official GST portal HSN/SAC catalog tables (schema & RLS managed here, not in route handlers).
    // Backend reads run with app.current_user_id set; uploads run inside a transaction with app.bypass_rls = 'on'.
    // Separate SELECT / INSERT / UPDATE / DELETE policies avoid Supabase "multiple permissive policies" warnings.
    await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`).catch((extErr) => {
      console.warn('ℹ️ pg_trgm extension notice:', extErr.message);
    });
    await pool.query(`
        DO $$
        BEGIN
          CREATE TABLE IF NOT EXISTS public.hsn_sac_master (
            code VARCHAR(10) PRIMARY KEY,
            description TEXT NOT NULL,
            category VARCHAR(12) NOT NULL DEFAULT 'goods',
            updated_at TIMESTAMPTZ DEFAULT NOW()
          );
          CREATE TABLE IF NOT EXISTS public.hsn_sac_meta (
            id INT PRIMARY KEY,
            file_name TEXT,
            row_count INT,
            file_created_at TEXT,
            file_modified_at TEXT,
            uploaded_at TIMESTAMPTZ DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS idx_hsn_sac_master_cat_code ON public.hsn_sac_master (category, code);
          BEGIN
            CREATE INDEX IF NOT EXISTS idx_hsn_sac_master_desc_trgm ON public.hsn_sac_master USING gin (description gin_trgm_ops);
          EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE 'Skipping optional idx_hsn_sac_master_desc_trgm: %', SQLERRM;
          END;

          -- public.hsn_sac_master RLS
          ALTER TABLE public.hsn_sac_master ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public.hsn_sac_master FORCE ROW LEVEL SECURITY;
          DROP POLICY IF EXISTS hsn_sac_master_backend_policy ON public.hsn_sac_master;
          DROP POLICY IF EXISTS hsn_sac_master_read_policy ON public.hsn_sac_master;
          DROP POLICY IF EXISTS hsn_sac_master_write_policy ON public.hsn_sac_master;
          DROP POLICY IF EXISTS hsn_sac_master_insert_policy ON public.hsn_sac_master;
          DROP POLICY IF EXISTS hsn_sac_master_update_policy ON public.hsn_sac_master;
          DROP POLICY IF EXISTS hsn_sac_master_delete_policy ON public.hsn_sac_master;
          CREATE POLICY hsn_sac_master_read_policy ON public.hsn_sac_master
            FOR SELECT
            USING (
              NULLIF((select current_setting('app.current_user_id', true)), '') IS NOT NULL
              OR (select current_setting('app.bypass_rls', true)) = 'on'
            );
          CREATE POLICY hsn_sac_master_insert_policy ON public.hsn_sac_master
            FOR INSERT
            WITH CHECK ((select current_setting('app.bypass_rls', true)) = 'on');
          CREATE POLICY hsn_sac_master_update_policy ON public.hsn_sac_master
            FOR UPDATE
            USING ((select current_setting('app.bypass_rls', true)) = 'on')
            WITH CHECK ((select current_setting('app.bypass_rls', true)) = 'on');
          CREATE POLICY hsn_sac_master_delete_policy ON public.hsn_sac_master
            FOR DELETE
            USING ((select current_setting('app.bypass_rls', true)) = 'on');

          -- public.hsn_sac_meta RLS
          ALTER TABLE public.hsn_sac_meta ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public.hsn_sac_meta FORCE ROW LEVEL SECURITY;
          DROP POLICY IF EXISTS hsn_sac_meta_backend_policy ON public.hsn_sac_meta;
          DROP POLICY IF EXISTS hsn_sac_meta_read_policy ON public.hsn_sac_meta;
          DROP POLICY IF EXISTS hsn_sac_meta_write_policy ON public.hsn_sac_meta;
          DROP POLICY IF EXISTS hsn_sac_meta_insert_policy ON public.hsn_sac_meta;
          DROP POLICY IF EXISTS hsn_sac_meta_update_policy ON public.hsn_sac_meta;
          DROP POLICY IF EXISTS hsn_sac_meta_delete_policy ON public.hsn_sac_meta;
          CREATE POLICY hsn_sac_meta_read_policy ON public.hsn_sac_meta
            FOR SELECT
            USING (
              NULLIF((select current_setting('app.current_user_id', true)), '') IS NOT NULL
              OR (select current_setting('app.bypass_rls', true)) = 'on'
            );
          CREATE POLICY hsn_sac_meta_insert_policy ON public.hsn_sac_meta
            FOR INSERT
            WITH CHECK ((select current_setting('app.bypass_rls', true)) = 'on');
          CREATE POLICY hsn_sac_meta_update_policy ON public.hsn_sac_meta
            FOR UPDATE
            USING ((select current_setting('app.bypass_rls', true)) = 'on')
            WITH CHECK ((select current_setting('app.bypass_rls', true)) = 'on');
          CREATE POLICY hsn_sac_meta_delete_policy ON public.hsn_sac_meta
            FOR DELETE
            USING ((select current_setting('app.bypass_rls', true)) = 'on');
        END $$;
      `);

    // ── Enforce RLS on all tables with user isolation ──
    const allTables = [
      'bill_items', 'shop_profiles', 'bill_templates', 'workspace_members',
      'products', 'product_price_history', 'product_stock_history', 'import_stock', 'import_stock_payments',
      'people', 'bills',
      'workflows', 'workflow_runs', 'chat_sessions', 'notes', 'emails', 'uoms', 'quotes',
      'quote_pdf_cache', 'workflow_outbox'
    ];

    console.log('Enforcing Row Level Security (RLS) and policies on all tables...');
    const authUidRes = await pool.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON p.pronamespace = n.oid
        WHERE n.nspname = 'auth' AND p.proname = 'uid'
      ) AS has_auth_uid
    `).catch(() => ({ rows: [{ has_auth_uid: false }] }));
    const hasAuthUid = Boolean(authUidRes.rows[0]?.has_auth_uid);

    for (const table of allTables) {
      try {
        await pool.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
        await pool.query(`DROP POLICY IF EXISTS user_isolation_policy ON ${table}`);

        const colsRes = await pool.query(`
          SELECT column_name
          FROM information_schema.columns
          WHERE table_name = $1 AND column_name IN ('user_id', 'workspace_owner_id', 'bill_id')
        `, [table]);

        const cols = colsRes.rows.map(r => r.column_name);
        // Wrap every STABLE call in a scalar subquery. Postgres then evaluates it
        // once per query (InitPlan) instead of once per row.
        const curUser = `(select current_setting('app.current_user_id', true))`;
        const bypassRls = `(select current_setting('app.bypass_rls', true))`;
        const uidText = `(select auth.uid())::text`;
        let usingExpr;
        if (cols.includes('user_id')) {
          usingExpr = hasAuthUid
            ? `${uidText} = user_id::text OR user_id::text = ${curUser} OR ${bypassRls} = 'on'`
            : `user_id::text = ${curUser} OR ${bypassRls} = 'on'`;
        } else if (cols.includes('workspace_owner_id')) {
          usingExpr = hasAuthUid
            ? `${uidText} = workspace_owner_id::text OR workspace_owner_id::text = ${curUser} OR ${bypassRls} = 'on'`
            : `workspace_owner_id::text = ${curUser} OR ${bypassRls} = 'on'`;
        } else if (cols.includes('bill_id')) {
          usingExpr = hasAuthUid
            ? `EXISTS (SELECT 1 FROM bills WHERE bills.id = ${table}.bill_id AND (bills.user_id::text = ${uidText} OR bills.user_id::text = ${curUser})) OR ${bypassRls} = 'on'`
            : `EXISTS (SELECT 1 FROM bills WHERE bills.id = ${table}.bill_id AND bills.user_id::text = ${curUser}) OR ${bypassRls} = 'on'`;
        } else {
          usingExpr = hasAuthUid
            ? `${uidText} IS NOT NULL OR ${curUser} IS NOT NULL OR ${bypassRls} = 'on'`
            : `${curUser} IS NOT NULL OR ${bypassRls} = 'on'`;
        }

        await pool.query(`
          CREATE POLICY user_isolation_policy ON ${table}
            FOR ALL
            USING (${usingExpr})
        `);
        console.log(`✅ RLS enabled & policy set on: ${table}`);
      } catch (err) {
        console.warn(`⚠️ Could not apply RLS policy on ${table}:`, err.message);
      }
    }

    // Config performance timeout
    try {
      await pool.query("ALTER SYSTEM SET idle_in_transaction_session_timeout = '30s'");
      await pool.query("ALTER SYSTEM SET idle_session_timeout = '10min'");
      await pool.query("SELECT pg_reload_conf()");
      console.log('✅ Set idle_in_transaction_session_timeout = 30s');
    } catch (tErr) {
      console.log('ℹ️ Session timeout notice:', tErr.message);
    }

    // Secure public.rls_auto_enable() if present so anon/authenticated cannot execute it via REST API
    try {
      await pool.query(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM pg_proc p 
            JOIN pg_namespace n ON p.pronamespace = n.oid 
            WHERE n.nspname = 'public' AND p.proname = 'rls_auto_enable'
          ) THEN
            EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC';
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
              EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM anon';
            END IF;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
              EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM authenticated';
            END IF;
          END IF;
        END $$;
      `);
      console.log('✅ Verified rls_auto_enable security permissions');
    } catch (secErr) {
      console.log('ℹ️ Security hardening notice:', secErr.message);
    }

    // ── Enable pg_trgm for fast ILIKE '%...%' search indexes ──
    await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`).catch((extErr) => {
      console.warn('ℹ️ pg_trgm extension notice:', extErr.message);
    });

    // ── Create missing foreign-key, filter, sort, and search indexes for performance optimization ──
    const indexQueries = [
      // Core existing FK / lookup indexes
      "CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items(bill_id)",
      "CREATE INDEX IF NOT EXISTS idx_bill_items_product_id ON bill_items(product_id)",
      "CREATE INDEX IF NOT EXISTS idx_bills_customer_id ON bills(customer_id)",
      "CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_id ON workflow_runs(workflow_id)",
      "CREATE INDEX IF NOT EXISTS idx_shop_profiles_email ON shop_profiles(LOWER(email))",
      "CREATE INDEX IF NOT EXISTS idx_shop_profiles_user_id ON shop_profiles(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_workspace_members_member_email ON workspace_members(LOWER(member_email))",
      "CREATE INDEX IF NOT EXISTS idx_workspace_members_owner_id ON workspace_members(workspace_owner_id)",
      "CREATE INDEX IF NOT EXISTS idx_products_user_id ON products(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_products_created_at ON products(created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_bills_user_id ON bills(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_bills_status ON bills(status)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_user_id ON quotes(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status)",
      "CREATE INDEX IF NOT EXISTS idx_people_user_id ON people(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_user_id ON import_stock(user_id)",

      // user_id indexes for RLS policies (avoid a sequential scan per query)
      "CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_id ON workflow_runs(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_workflow_outbox_user_id ON workflow_outbox(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_workflows_user_id ON workflows(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_product_stock_history_user_id ON product_stock_history(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_product_price_history_user_id ON product_price_history(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_emails_user_id ON emails(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_uoms_user_id ON uoms(user_id)",

      // shop_profiles & workspace_members
      "CREATE INDEX IF NOT EXISTS idx_shop_profiles_user_id_text ON shop_profiles((user_id::text))",
      "CREATE INDEX IF NOT EXISTS idx_shop_profiles_email_trim ON shop_profiles(LOWER(TRIM(email)))",
      "CREATE INDEX IF NOT EXISTS idx_workspace_members_owner_lower ON workspace_members(LOWER(workspace_owner_id))",
      "CREATE INDEX IF NOT EXISTS idx_workspace_members_email_created ON workspace_members(LOWER(member_email), created_at ASC)",
      "CREATE INDEX IF NOT EXISTS idx_removed_members_email_lower ON removed_members(LOWER(email))",

      // products
      "CREATE INDEX IF NOT EXISTS idx_products_user_status_created ON products(user_id, status, created_at DESC, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_products_user_category ON products(user_id, category)",
      "CREATE INDEX IF NOT EXISTS idx_products_user_status_price ON products(user_id, status, price)",
      "CREATE INDEX IF NOT EXISTS idx_products_user_status_stock ON products(user_id, status, stock)",
      "CREATE INDEX IF NOT EXISTS idx_products_user_hsn ON products(user_id, official_hsn)",
      "CREATE INDEX IF NOT EXISTS idx_products_user_name_lower ON products(user_id, LOWER(TRIM(name)))",
      "CREATE INDEX IF NOT EXISTS idx_products_user_updated_created ON products(user_id, updated_at DESC, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON products USING gin (name gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_products_sku_trgm ON products USING gin (sku gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_products_hsn_trgm ON products USING gin (official_hsn gin_trgm_ops)",

      // product_price_history & product_stock_history
      "CREATE INDEX IF NOT EXISTS idx_product_price_history_prod_user_created ON product_price_history(product_id, user_id, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_product_stock_history_prod_user_created ON product_stock_history(product_id, user_id, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_product_stock_history_prod_type ON product_stock_history(product_id, change_type)",

      // import_stock & import_stock_payments
      "CREATE INDEX IF NOT EXISTS idx_import_stock_user_created ON import_stock(user_id, created_at DESC, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_user_status_created ON import_stock(user_id, status, created_at DESC, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_user_name ON import_stock(user_id, name)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_user_sku ON import_stock(user_id, sku)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_user_name_lower ON import_stock(user_id, LOWER(TRIM(name)))",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_name_trgm ON import_stock USING gin (name gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_sku_trgm ON import_stock USING gin (sku gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_hsn_trgm ON import_stock USING gin (official_hsn gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_buyer_trgm ON import_stock USING gin (buyer_name gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_import_stock_payments_stock_user_created ON import_stock_payments(import_stock_id, user_id, created_at DESC)",

      // people
      "CREATE INDEX IF NOT EXISTS idx_people_user_created ON people(user_id, created_at DESC, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_people_user_status_persona ON people(user_id, status, persona)",
      "CREATE INDEX IF NOT EXISTS idx_people_user_name ON people(user_id, name)",
      "CREATE INDEX IF NOT EXISTS idx_people_name_trgm ON people USING gin (name gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_people_email_trgm ON people USING gin (email gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_people_company_trgm ON people USING gin (company gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_people_company_name_trgm ON people USING gin (company_name gin_trgm_ops)",

      // bills
      "CREATE INDEX IF NOT EXISTS idx_bills_user_created_id ON bills(user_id, created_at DESC, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_bills_user_amount ON bills(user_id, amount, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_bills_bill_number ON bills(bill_number)",
      "CREATE INDEX IF NOT EXISTS idx_bills_user_bill_number ON bills(user_id, bill_number)",
      "CREATE INDEX IF NOT EXISTS idx_bills_order_number ON bills(order_number)",
      "CREATE INDEX IF NOT EXISTS idx_bills_user_order_number ON bills(user_id, order_number)",
      "CREATE INDEX IF NOT EXISTS idx_bills_created_by_email_lower ON bills(LOWER(created_by_email))",
      "CREATE INDEX IF NOT EXISTS idx_bills_ist_date ON bills(((created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date))",
      "CREATE INDEX IF NOT EXISTS idx_bills_notes_trgm ON bills USING gin (notes gin_trgm_ops)",

      // quotes
      "CREATE INDEX IF NOT EXISTS idx_quotes_user_status_lower_created ON quotes(user_id, LOWER(status), created_at DESC, id DESC)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_order_number ON quotes(order_number)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_customer_name_lower ON quotes(LOWER(customer_name))",
      "CREATE INDEX IF NOT EXISTS idx_quotes_number_trgm ON quotes USING gin (quote_number gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_order_number_trgm ON quotes USING gin (order_number gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_customer_name_trgm ON quotes USING gin (customer_name gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_quotes_customer_email_trgm ON quotes USING gin (customer_email gin_trgm_ops)",

      // workflows & workflow_runs
      "CREATE INDEX IF NOT EXISTS idx_workflows_user_starred_created ON workflows(user_id, is_starred DESC, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_workflows_user_live_updated ON workflows(user_id, is_live, updated_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_text_created ON workflow_runs((user_id::text), created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf_created ON workflow_runs(workflow_id, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_workflow_runs_executing_created ON workflow_runs(created_at) WHERE status = 'Executing'",

      // bill_templates, uoms, chat_sessions, notes, emails
      "CREATE INDEX IF NOT EXISTS idx_bill_templates_user_created ON bill_templates(user_id, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_bill_templates_user_default ON bill_templates(user_id, is_default)",
      "CREATE INDEX IF NOT EXISTS idx_uoms_user_text_id ON uoms((user_id::text), id ASC)",
      "CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON chat_sessions(user_id, updated_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_notes_user_updated ON notes(user_id, updated_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_emails_user_dir_created ON emails(user_id, direction, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_notes_title_trgm ON notes USING gin (title gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_notes_body_trgm ON notes USING gin (body gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_emails_from_name_trgm ON emails USING gin (from_name gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_emails_from_email_trgm ON emails USING gin (from_email gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_emails_subject_trgm ON emails USING gin (subject gin_trgm_ops)",
      "CREATE INDEX IF NOT EXISTS idx_emails_body_trgm ON emails USING gin (body gin_trgm_ops)"
    ];

    console.log('Creating missing foreign-key indexes...');
    // These indexes were removed after the InsForge advisor reported zero scans.
    // Keep init-db from recreating them on subsequent runs.
    const advisorUnusedIndexes = new Set([
      'idx_import_stock_user_status_created', 'idx_products_sku_trgm', 'idx_bills_notes_trgm',
      'idx_products_user_id', 'idx_bills_status', 'idx_bills_user_amount', 'idx_bills_user_created_id',
      'idx_products_user_status_created', 'idx_bills_created_by_email_lower', 'idx_people_email_trgm',
      'idx_people_name_trgm', 'idx_products_name_trgm', 'idx_workspace_members_owner_id',
      'idx_products_user_status_stock', 'idx_emails_from_email_trgm', 'idx_bills_user_id',
      'idx_bills_user_bill_number', 'idx_bills_order_number',
      'idx_products_hsn_trgm', 'idx_workflows_user_starred_created', 'idx_import_stock_hsn_trgm',
      'idx_workflows_user_live_updated', 'idx_products_created_at', 'idx_emails_from_name_trgm',
      'idx_shop_profiles_user_id', 'idx_quotes_customer_email_trgm', 'idx_people_company_trgm',
      'idx_import_stock_user_id', 'idx_products_user_status_price', 'idx_notes_body_trgm',
      'idx_import_stock_user_sku', 'idx_workspace_members_owner_lower', 'idx_emails_body_trgm',
      'idx_workspace_members_member_email', 'idx_products_user_hsn', 'idx_shop_profiles_email_trim',
      'idx_people_company_name_trgm', 'idx_quotes_customer_name_trgm',
      'idx_emails_subject_trgm', 'idx_product_stock_history_prod_user_created',
      'idx_import_stock_user_name', 'idx_quotes_order_number_trgm', 'idx_products_user_category',
      'idx_import_stock_sku_trgm', 'idx_product_price_history_prod_user_created',
      'idx_product_stock_history_prod_type', 'idx_import_stock_buyer_trgm', 'idx_import_stock_name_trgm',
      'idx_products_user_name_lower', 'idx_notes_title_trgm', 'idx_bill_items_product_id',
      'idx_quotes_number_trgm'
    ]);
    for (const q of indexQueries) {
      const indexName = q.match(/\bidx_[a-z0-9_]+\b/)?.[0];
      if (advisorUnusedIndexes.has(indexName)) continue;
      try {
        await pool.query(q);
        console.log(`✅ Index verified/created: ${q}`);
      } catch (err) {
        console.warn(`⚠️ Could not create index (${q}):`, err.message);
      }
    }

    await pool.query('DROP TABLE IF EXISTS bill_template_memory').catch(() => { });
    await pool.query('DROP TABLE IF EXISTS notifications').catch(() => { });

    // ── Backfill initial & imported stock history for any existing products missing added event ──
    try {
      const backfillRes = await pool.query(`
        INSERT INTO product_stock_history (product_id, user_id, change_type, qty_change, stock_before, stock_after, loose_kg_after, source, notes, created_at)
        SELECT 
          p.id AS product_id,
          p.user_id,
          'added' AS change_type,
          orig.original_stock AS qty_change,
          0 AS stock_before,
          orig.original_stock AS stock_after,
          0 AS loose_kg_after,
          CASE WHEN i.id IS NOT NULL THEN 'Stock Import' ELSE 'Initial Base Stock' END AS source,
          CASE 
            WHEN i.id IS NOT NULL THEN CONCAT('Imported ', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM orig.original_stock::numeric::text)), ' ', CASE WHEN COALESCE(p.package_quantity, 1) > 1 THEN CASE WHEN LOWER(COALESCE(p.unit, '')) IN ('mtr', 'mtrs', 'meter', 'meters', 'm') THEN 'Rolls' WHEN LOWER(COALESCE(p.unit, '')) IN ('ft', 'feet', 'foot') THEN 'Bundles' WHEN LOWER(COALESCE(p.unit, '')) IN ('ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres', 'l') THEN 'Drums' WHEN LOWER(COALESCE(p.unit, '')) IN ('box', 'boxes') THEN 'Boxes' ELSE 'Bags' END ELSE COALESCE(p.unit, 'pcs') END, ' via Stock Import', CASE WHEN i.buyer_name IS NOT NULL AND i.buyer_name <> '' THEN CONCAT(' (Supplier: ', i.buyer_name, ')') ELSE '' END)
            ELSE CONCAT('Initial base stock of ', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM orig.original_stock::numeric::text)), ' ', CASE WHEN COALESCE(p.package_quantity, 1) > 1 THEN CASE WHEN LOWER(COALESCE(p.unit, '')) IN ('mtr', 'mtrs', 'meter', 'meters', 'm') THEN 'Rolls' WHEN LOWER(COALESCE(p.unit, '')) IN ('ft', 'feet', 'foot') THEN 'Bundles' WHEN LOWER(COALESCE(p.unit, '')) IN ('ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres', 'l') THEN 'Drums' WHEN LOWER(COALESCE(p.unit, '')) IN ('box', 'boxes') THEN 'Boxes' ELSE 'Bags' END ELSE COALESCE(p.unit, 'pcs') END)
          END AS notes,
          COALESCE(i.created_at, p.created_at, NOW()) AS created_at
        FROM products p
        CROSS JOIN LATERAL (
          SELECT COALESCE(
            (SELECT MAX(psh.stock_before::numeric) FROM product_stock_history psh WHERE psh.product_id = p.id),
            (SELECT i_sub.stock::numeric FROM import_stock i_sub WHERE (i_sub.user_id = p.user_id OR i_sub.user_id = 'default-user') AND (i_sub.sku = p.sku OR LOWER(TRIM(i_sub.name)) = LOWER(TRIM(p.name))) ORDER BY i_sub.id DESC LIMIT 1),
            p.stock::numeric,
            0
          ) AS original_stock
        ) orig
        LEFT JOIN LATERAL (
          SELECT id, buyer_name, created_at
          FROM import_stock
          WHERE (user_id = p.user_id OR user_id = 'default-user')
            AND (sku = p.sku OR LOWER(TRIM(name)) = LOWER(TRIM(p.name)))
          ORDER BY id DESC LIMIT 1
        ) i ON true
        WHERE orig.original_stock > 0
          AND NOT EXISTS (
            SELECT 1 FROM product_stock_history psh 
            WHERE psh.product_id = p.id AND psh.change_type = 'added'
          )
        RETURNING id;
      `);
      if (backfillRes.rows.length > 0) {
        console.log(`✅ Backfilled initial/imported stock history for ${backfillRes.rows.length} existing products.`);
      }
    } catch (bfErr) {
      console.warn('ℹ️ Stock history backfill notice:', bfErr.message);
    }

  } catch (error) {
    console.error('Error creating tables:', error);
  } finally {
    pool.end();
  }
}

createTables();
