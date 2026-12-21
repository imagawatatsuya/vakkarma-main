--migrate:up
CREATE SCHEMA app_security;
REVOKE ALL ON SCHEMA app_security FROM PUBLIC;
CREATE TABLE app_security.rate_limits (
  bucket_key text NOT NULL,
  window_id bigint NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (bucket_key, window_id)
);
CREATE INDEX rate_limits_expires_at_idx ON app_security.rate_limits (expires_at);
REVOKE ALL ON app_security.rate_limits FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA app_security FROM anon';
    EXECUTE 'REVOKE ALL ON app_security.rate_limits FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA app_security FROM authenticated';
    EXECUTE 'REVOKE ALL ON app_security.rate_limits FROM authenticated';
  END IF;
END $$;

--migrate:down
DROP TABLE app_security.rate_limits;
DROP SCHEMA app_security;
