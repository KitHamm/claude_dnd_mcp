-- Run once on the droplet as a Postgres superuser, e.g.:
--   sudo -u postgres psql -v dnd_password="'PASTE_A_LONG_RANDOM_PASSWORD'" -f postgres-setup.sql
-- Generate the password with:  openssl rand -hex 24   (hex only, so it is safe inside DATABASE_URL)
--
-- This creates a dedicated login role and database. It does not touch your existing databases or roles.

CREATE ROLE dnd LOGIN PASSWORD :dnd_password;
CREATE DATABASE dnd OWNER dnd;

-- Only the dnd role (and superusers) may connect to this database.
REVOKE CONNECT ON DATABASE dnd FROM PUBLIC;
GRANT CONNECT ON DATABASE dnd TO dnd;
