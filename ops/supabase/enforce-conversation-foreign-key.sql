-- Apply only after all old writers have been retired. See security-operations.md.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.responses r LEFT JOIN public.threads t ON t.id = r.thread_id WHERE t.id IS NULL) THEN
    RAISE EXCEPTION 'Orphan responses exist; investigate before adding the constraint';
  END IF;
END $$;
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.responses ADD CONSTRAINT responses_thread_id_fkey
  FOREIGN KEY (thread_id) REFERENCES public.threads(id) NOT VALID;
COMMIT;
ALTER TABLE public.responses VALIDATE CONSTRAINT responses_thread_id_fkey;
