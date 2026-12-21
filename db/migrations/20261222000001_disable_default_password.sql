--migrate:up
-- Disable the publicly known initial password if it is still in use.
UPDATE config SET admin_password = '!disabled!'
WHERE admin_password = '$2b$10$9gxLQMYSDoBdbz/1znmieu1vjhZ2VGzKd21azF112uG45DvQNn0E6';

--migrate:down
-- Never restore a publicly known password.
SELECT 1;
