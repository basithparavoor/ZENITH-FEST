-- =========================================================================
-- FestOS Hotfix: Restore Users & Judges Visibility (public.users RLS)
-- Epoch: 2026-12-06
-- Mode: Safe, Idempotent & Linter-Compliant
-- =========================================================================
-- Restores SELECT and management access on public.users for Super Admin,
-- Master Admin, Admin, and Manager Hub after removing "Allow All Access Users",
-- without tripping Supabase Linter's rls_policy_always_true warning.
-- =========================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow All Access Users" ON public.users;
DROP POLICY IF EXISTS "Public Full Access Users" ON public.users;
DROP POLICY IF EXISTS "Public Read Users Safe" ON public.users;
DROP POLICY IF EXISTS "Tenant_Isolation_Users_Select" ON public.users;
DROP POLICY IF EXISTS "Tenant_Isolation_Users_Mutate" ON public.users;

CREATE POLICY "Tenant_Isolation_Users_Select" ON public.users
    FOR SELECT TO anon, authenticated
    USING (
        public.is_super_admin()
        OR (
            public.current_fest_id() IS NOT NULL
            AND (
                fest_id = public.current_fest_id()
                OR (fest_id IS NULL AND role <> 'super_admin')
            )
        )
    );

CREATE POLICY "Tenant_Isolation_Users_Mutate" ON public.users
    FOR ALL TO anon, authenticated
    USING (
        public.is_super_admin()
        OR (
            public.current_fest_id() IS NOT NULL
            AND (
                fest_id = public.current_fest_id()
                OR (fest_id IS NULL AND role <> 'super_admin')
            )
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            public.current_fest_id() IS NOT NULL
            AND fest_id = public.current_fest_id()
            AND role <> 'super_admin'
        )
    );

SELECT 'Users & Judges RLS policies restored successfully!' AS result;
