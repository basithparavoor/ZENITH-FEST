-- =========================================================================
-- FestOS Enterprise Multi-Tenant Database Schema for Supabase
-- Copy and run this script in your Supabase Dashboard -> SQL Editor
-- =========================================================================

-- 1. Create FESTS Table (Multi-Tenancy Engine)
CREATE TABLE IF NOT EXISTS public.fests (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    domain TEXT,
    public_results_slug TEXT DEFAULT 'results',
    status TEXT DEFAULT 'active',
    venue TEXT,
    start_date DATE,
    end_date DATE,
    logo TEXT,
    theme_color TEXT DEFAULT '#6366F1',
    description TEXT,
    feature_flags JSONB DEFAULT '{
        "feature_judging": true,
        "feature_stage_display": true,
        "feature_spectator_qr": true,
        "feature_poster_generator": true,
        "feature_participant_portal": true,
        "feature_squad_roster": true,
        "feature_website_customizer": true,
        "feature_program_reports": true,
        "feature_announcements": true,
        "feature_wall_of_fame": true
    }'::jsonb,
    settings JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Drop old restrictive role check constraints on USERS dynamically and add updated constraint
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT conname 
        FROM pg_constraint 
        WHERE conrelid = 'public.users'::regclass 
        AND contype = 'c' 
        AND pg_get_constraintdef(oid) ILIKE '%role%'
    ) LOOP
        EXECUTE 'ALTER TABLE public.users DROP CONSTRAINT IF EXISTS ' || quote_ident(r.conname);
    END LOOP;
END $$;

ALTER TABLE public.users ADD CONSTRAINT users_role_check 
    CHECK (role IN ('super_admin', 'master_admin', 'admin', 'fest_manager', 'team_manager', 'stage_controller', 'judge', 'announcer', 'student', 'participant', 'controller'));

-- 3. Ensure fest_id & all required columns exist across ALL tables (Safe & Idempotent)
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS password_history JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS team_id UUID;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS roles JSONB DEFAULT '[]'::jsonb;

ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS eligible_classes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.teams ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.participants ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.participants ADD COLUMN IF NOT EXISTS class_name TEXT;
ALTER TABLE public.competitions ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.judgements ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.participant_competitions ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.templates ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.appeals ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.enquiries ADD COLUMN IF NOT EXISTS fest_id TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS fest_id TEXT;

-- 4. Create CLIENT ENQUIRIES Table (Landing Page Leads)
CREATE TABLE IF NOT EXISTS public.enquiries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_name TEXT NOT NULL,
    organization TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    fest_date DATE,
    expected_attendees TEXT,
    message TEXT,
    status TEXT DEFAULT 'new',
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Create AUDIT LOGS Table (Centralized Telemetry)
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id TEXT PRIMARY KEY,
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    category TEXT NOT NULL,
    action TEXT NOT NULL,
    details JSONB DEFAULT '{}'::jsonb,
    severity TEXT DEFAULT 'INFO',
    username TEXT,
    url TEXT,
    fest_id TEXT REFERENCES public.fests(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Insert Initial Default Festival (Zenith Fest 2026)
INSERT INTO public.fests (id, name, slug, domain, public_results_slug, status, venue, start_date, end_date, logo, theme_color)
VALUES (
    'fest_zenith_2026',
    'Zenith Fest 2026',
    'zenith26',
    'zenith26.festos.app',
    'results',
    'active',
    'Main Stadium Arena',
    '2026-10-15',
    '2026-10-18',
    'festos-logo.svg',
    '#6366F1'
)
ON CONFLICT (id) DO UPDATE 
SET name = EXCLUDED.name, slug = EXCLUDED.slug, domain = EXCLUDED.domain;

-- 7. Ensure Settings table exists for festival-specific configurations
CREATE TABLE IF NOT EXISTS public.settings (
    id TEXT PRIMARY KEY,
    value JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Backfill existing records to Zenith Fest (Preserves all historical data for Zenith Fest)
UPDATE public.categories SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.stages SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;

-- Replace legacy single-tenant global stage_no unique constraint with per-fest uniqueness
ALTER TABLE public.stages DROP CONSTRAINT IF EXISTS stages_stage_no_key;
DROP INDEX IF EXISTS public.stages_stage_no_key;
CREATE UNIQUE INDEX IF NOT EXISTS stages_fest_id_stage_no_key ON public.stages (fest_id, stage_no);
UPDATE public.teams SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.participants SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.competitions SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.judgements SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.participant_competitions SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.users SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL AND role != 'super_admin';
UPDATE public.templates SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;
UPDATE public.appeals SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;

-- 8. Insert Default Super Admin Root Account safely
CREATE UNIQUE INDEX IF NOT EXISTS users_username_key ON public.users (username);

INSERT INTO public.users (username, password_hash, role)
VALUES ('superadmin', 'superadmin123', 'super_admin')
ON CONFLICT (username) DO UPDATE
SET role = 'super_admin';

-- 9. Helper Functions & Row Level Security
CREATE OR REPLACE FUNCTION public.current_fest_id()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    _claims JSONB;
    _headers JSONB;
    _fest_id TEXT;
BEGIN
    BEGIN
        _claims := current_setting('request.jwt.claims', true)::jsonb;
    EXCEPTION WHEN OTHERS THEN
        _claims := NULL;
    END;

    IF _claims IS NOT NULL THEN
        _fest_id := NULLIF(_claims->'app_metadata'->>'fest_id', '');
        IF _fest_id IS NOT NULL THEN
            RETURN _fest_id;
        END IF;

        _fest_id := NULLIF(_claims->>'fest_id', '');
        IF _fest_id IS NOT NULL THEN
            RETURN _fest_id;
        END IF;
    END IF;

    BEGIN
        _headers := current_setting('request.headers', true)::jsonb;
    EXCEPTION WHEN OTHERS THEN
        _headers := NULL;
    END;

    IF _headers IS NOT NULL THEN
        _fest_id := NULLIF(_headers->>'x-fest-id', '');
        IF _fest_id IS NOT NULL THEN
            RETURN _fest_id;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    _claims JSONB;
    _headers JSONB;
    _role TEXT;
    _email TEXT;
BEGIN
    BEGIN
        _claims := current_setting('request.jwt.claims', true)::jsonb;
    EXCEPTION WHEN OTHERS THEN
        _claims := NULL;
    END;

    IF _claims IS NOT NULL THEN
        _role := _claims->'app_metadata'->>'role';
        _email := _claims->>'email';

        IF _role = 'super_admin' OR _email = 'admin@festos.com' THEN
            RETURN TRUE;
        END IF;
    END IF;

    BEGIN
        _headers := current_setting('request.headers', true)::jsonb;
    EXCEPTION WHEN OTHERS THEN
        _headers := NULL;
    END;

    IF _headers IS NOT NULL THEN
        IF (_headers->>'x-festos-role' = 'super_admin' OR _headers->>'x-role' = 'super_admin')
           AND _headers->>'x-festos-auth' = 'super_admin_verified' THEN
            RETURN TRUE;
        END IF;
    END IF;

    RETURN FALSE;
END;
$$;

ALTER TABLE public.fests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public Full Access Fests" ON public.fests;
DROP POLICY IF EXISTS "Tenant_Isolation_Fests_Select" ON public.fests;
DROP POLICY IF EXISTS "Tenant_Isolation_Fests_Mutate" ON public.fests;
CREATE POLICY "Tenant_Isolation_Fests_Select" ON public.fests FOR SELECT USING (true);
CREATE POLICY "Tenant_Isolation_Fests_Mutate" ON public.fests FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "Public Insert Enquiries" ON public.enquiries;
DROP POLICY IF EXISTS "Public Full Access Enquiries" ON public.enquiries;
DROP POLICY IF EXISTS "Public_Submit_Enquiries" ON public.enquiries;
DROP POLICY IF EXISTS "SuperAdmin_Manage_Enquiries" ON public.enquiries;
DROP POLICY IF EXISTS "SuperAdmin_Update_Enquiries" ON public.enquiries;
DROP POLICY IF EXISTS "SuperAdmin_Delete_Enquiries" ON public.enquiries;
CREATE POLICY "Public_Submit_Enquiries" ON public.enquiries FOR INSERT WITH CHECK (NULLIF(TRIM(client_name), '') IS NOT NULL AND NULLIF(TRIM(email), '') IS NOT NULL);
CREATE POLICY "SuperAdmin_Manage_Enquiries" ON public.enquiries FOR SELECT USING (public.is_super_admin());
CREATE POLICY "SuperAdmin_Update_Enquiries" ON public.enquiries FOR UPDATE USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());
CREATE POLICY "SuperAdmin_Delete_Enquiries" ON public.enquiries FOR DELETE USING (public.is_super_admin());

DROP POLICY IF EXISTS "Public Full Access Audit Logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Tenant_Isolation_AuditLogs_Select" ON public.audit_logs;
DROP POLICY IF EXISTS "Tenant_Isolation_AuditLogs_Insert" ON public.audit_logs;
DROP POLICY IF EXISTS "Tenant_Isolation_AuditLogs_Admin" ON public.audit_logs;
CREATE POLICY "Tenant_Isolation_AuditLogs_Select" ON public.audit_logs FOR SELECT USING (public.is_super_admin() OR (public.current_fest_id() IS NOT NULL AND fest_id = public.current_fest_id()));
CREATE POLICY "Tenant_Isolation_AuditLogs_Insert" ON public.audit_logs FOR INSERT WITH CHECK (NULLIF(TRIM(action), '') IS NOT NULL AND NULLIF(TRIM(category), '') IS NOT NULL AND (public.is_super_admin() OR public.current_fest_id() IS NOT NULL OR fest_id IS NULL));
CREATE POLICY "Tenant_Isolation_AuditLogs_Admin" ON public.audit_logs FOR DELETE USING (public.is_super_admin());

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow All Access Users" ON public.users;
DROP POLICY IF EXISTS "Public Full Access Users" ON public.users;
DROP POLICY IF EXISTS "Public Read Users Safe" ON public.users;
DROP POLICY IF EXISTS "Tenant_Isolation_Users_Select" ON public.users;
DROP POLICY IF EXISTS "Tenant_Isolation_Users_Mutate" ON public.users;
CREATE POLICY "Tenant_Isolation_Users_Select" ON public.users FOR SELECT TO anon, authenticated USING (public.is_super_admin() OR (public.current_fest_id() IS NOT NULL AND (fest_id = public.current_fest_id() OR (fest_id IS NULL AND role <> 'super_admin'))));
CREATE POLICY "Tenant_Isolation_Users_Mutate" ON public.users FOR ALL TO anon, authenticated USING (public.is_super_admin() OR (public.current_fest_id() IS NOT NULL AND (fest_id = public.current_fest_id() OR (fest_id IS NULL AND role <> 'super_admin')))) WITH CHECK (public.is_super_admin() OR (public.current_fest_id() IS NOT NULL AND fest_id = public.current_fest_id() AND role <> 'super_admin'));

-- 10. Enable Realtime Publications (Safely adds tables without throwing if already present)
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.fests;
EXCEPTION
    WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;

DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.enquiries;
EXCEPTION
    WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;

-- 11. Create BROADCASTS & NOTIFICATIONS Table (Emergency Alerts & Master Admin Notices)
CREATE TABLE IF NOT EXISTS public.broadcasts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    severity TEXT DEFAULT 'info', -- 'info', 'warning', 'danger', 'success'
    target_fest_id TEXT DEFAULT 'all', -- 'all' or specific fest_id
    target_role TEXT DEFAULT 'all', -- 'all', 'master_admin', 'judge', etc.
    attachment JSONB DEFAULT NULL, -- { name: text, url: text, size: number }
    is_banner BOOLEAN DEFAULT true,
    is_active BOOLEAN DEFAULT true,
    created_by TEXT DEFAULT 'superadmin',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ
);

ALTER TABLE public.broadcasts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public Full Access Broadcasts" ON public.broadcasts;
DROP POLICY IF EXISTS "Public_Read_Broadcasts" ON public.broadcasts;
DROP POLICY IF EXISTS "SuperAdmin_Manage_Broadcasts" ON public.broadcasts;
CREATE POLICY "Public_Read_Broadcasts" ON public.broadcasts FOR SELECT USING (true);
CREATE POLICY "SuperAdmin_Manage_Broadcasts" ON public.broadcasts FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.broadcasts;
EXCEPTION
    WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
