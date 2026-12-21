-- Read-only checks for an existing VakKarma database.
-- Review the result privately. This does not change data or permissions.
SELECT jsonb_build_object(
  'tables', (SELECT jsonb_agg(jsonb_build_object('table', c.relname, 'rls', c.relrowsecurity) ORDER BY c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname IN ('threads', 'responses', 'config') AND c.relkind = 'r'),
  'columns', (SELECT jsonb_agg(jsonb_build_object('table', table_name, 'column', column_name, 'type', data_type)
    ORDER BY table_name, ordinal_position)
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('threads', 'responses', 'config')),
  'public_column_access', (SELECT jsonb_agg(jsonb_build_object('role', r.rolname, 'table', table_name, 'column', column_name,
      'select', has_column_privilege(r.oid, format('%I.%I', table_schema, table_name), column_name, 'SELECT'),
      'insert', has_column_privilege(r.oid, format('%I.%I', table_schema, table_name), column_name, 'INSERT'),
      'update', has_column_privilege(r.oid, format('%I.%I', table_schema, table_name), column_name, 'UPDATE'))
    ORDER BY r.rolname, table_name, ordinal_position)
    FROM information_schema.columns CROSS JOIN pg_roles r
    WHERE table_schema = 'public' AND table_name IN ('threads', 'responses', 'config')
      AND r.rolname IN ('anon', 'authenticated')),
  'policies', (SELECT jsonb_agg(jsonb_build_object('table', tablename, 'name', policyname, 'command', cmd, 'roles', roles)
    ORDER BY tablename, policyname) FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('threads', 'responses', 'config')),
  'public_views', (SELECT jsonb_agg(c.relname ORDER BY c.relname) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')),
  'executable_security_definer_functions', (SELECT jsonb_agg(p.proname ORDER BY p.proname)
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef AND EXISTS (
      SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated')
        AND has_function_privilege(r.oid, p.oid, 'EXECUTE'))),
  'dbmate_history_exists', to_regclass('public.schema_migrations') IS NOT NULL,
  'security_schema_exists', to_regnamespace('app_security') IS NOT NULL,
  'orphan_responses_exist', EXISTS (SELECT 1 FROM public.responses r
    LEFT JOIN public.threads t ON t.id = r.thread_id WHERE t.id IS NULL)
) AS preflight;
