-- Run once with psql or the SQL editor as the table owner after migrations.
-- Replace every vakkarma_app identifier with the dedicated LOGIN role name.
-- Create the role and set its password through a secure channel beforehand.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE app_oid oid;
BEGIN
  SELECT oid INTO app_oid FROM pg_roles
  WHERE rolname = 'vakkarma_app' AND rolcanlogin AND NOT rolsuper
    AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication;
  IF app_oid IS NULL THEN
    RAISE EXCEPTION 'A dedicated non-privileged LOGIN role is required';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'app_security.rate_limits'::regclass AND relowner = app_oid) THEN
    RAISE EXCEPTION 'The application role must not own the rate limit table';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = app_oid) THEN
    RAISE EXCEPTION 'The application role must not inherit other roles';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.threads'::regclass,
      'public.responses'::regclass, 'public.config'::regclass)
      AND (NOT relrowsecurity OR relowner = app_oid)) THEN
    RAISE EXCEPTION 'RLS must be enabled and the application role must not own the tables';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public, app_security TO vakkarma_app;
GRANT SELECT, INSERT ON public.threads, public.responses TO vakkarma_app;
GRANT UPDATE (updated_at) ON public.threads TO vakkarma_app;
GRANT SELECT (board_name, local_rule, nanashi_name, max_content_length, admin_password)
  ON public.config TO vakkarma_app;
GRANT UPDATE (board_name, local_rule, nanashi_name, max_content_length, admin_password)
  ON public.config TO vakkarma_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app_security.rate_limits TO vakkarma_app;
CREATE POLICY vakkarma_app_read_threads ON public.threads FOR SELECT TO vakkarma_app USING (true);
CREATE POLICY vakkarma_app_insert_threads ON public.threads FOR INSERT TO vakkarma_app WITH CHECK (true);
CREATE POLICY vakkarma_app_update_threads ON public.threads FOR UPDATE TO vakkarma_app USING (true) WITH CHECK (true);
CREATE POLICY vakkarma_app_read_responses ON public.responses FOR SELECT TO vakkarma_app USING (true);
CREATE POLICY vakkarma_app_insert_responses ON public.responses FOR INSERT TO vakkarma_app WITH CHECK (true);
CREATE POLICY vakkarma_app_read_config ON public.config FOR SELECT TO vakkarma_app USING (true);
CREATE POLICY vakkarma_app_update_config ON public.config FOR UPDATE TO vakkarma_app USING (true) WITH CHECK (true);
-- Reject inherited PUBLIC or pre-existing grants that exceed this role's intended access.
DO $$
BEGIN
  IF has_table_privilege('vakkarma_app', 'public.threads', 'DELETE,TRUNCATE,TRIGGER')
    OR has_table_privilege('vakkarma_app', 'public.responses', 'DELETE,TRUNCATE,TRIGGER')
    OR has_table_privilege('vakkarma_app', 'public.config', 'DELETE,TRUNCATE,TRIGGER')
    OR has_any_column_privilege('vakkarma_app', 'public.responses', 'UPDATE,REFERENCES')
    OR has_table_privilege('vakkarma_app', 'public.config', 'SELECT,UPDATE')
    OR has_any_column_privilege('vakkarma_app', 'public.config', 'INSERT,REFERENCES')
    OR has_table_privilege('vakkarma_app', 'app_security.rate_limits', 'TRUNCATE,TRIGGER,REFERENCES')
    OR has_any_column_privilege('vakkarma_app', 'app_security.rate_limits', 'REFERENCES')
    OR has_any_column_privilege('vakkarma_app', 'public.threads', 'REFERENCES')
    OR EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'config'
        AND column_name NOT IN ('board_name', 'local_rule', 'nanashi_name', 'max_content_length', 'admin_password')
        AND has_column_privilege('vakkarma_app', 'public.config', column_name, 'SELECT,UPDATE'))
    OR EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'threads' AND column_name <> 'updated_at'
        AND has_column_privilege('vakkarma_app', 'public.threads', column_name, 'UPDATE'))
  THEN
    RAISE EXCEPTION 'Application role has unexpected effective privileges; inspect existing and PUBLIC grants';
  END IF;
END $$;
COMMIT;
