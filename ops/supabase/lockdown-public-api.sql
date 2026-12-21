-- Run only after the preflight and role checks in docs/security-operations.md.
-- The board connects directly to Postgres. The maintenance probe needs threads.id.
BEGIN;
REVOKE ALL PRIVILEGES ON TABLE public.threads, public.responses, public.config
  FROM PUBLIC, anon, authenticated;
-- Table-level REVOKE does not remove pre-existing column-level grants.
REVOKE ALL PRIVILEGES (id, title, posted_at, updated_at, epoch_id)
  ON TABLE public.threads FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES (id, thread_id, response_number, author_name, mail,
  posted_at, response_content, hash_id, trip)
  ON TABLE public.responses FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES (board_name, local_rule, nanashi_name, max_content_length, admin_password)
  ON TABLE public.config FROM PUBLIC, anon, authenticated;
GRANT SELECT (id) ON TABLE public.threads TO anon, authenticated;
COMMIT;
