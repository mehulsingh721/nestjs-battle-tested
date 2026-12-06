-- Copy to infra/postgres/init.sql. Postgres runs it once, on an empty data
-- volume (docker-entrypoint-initdb.d). Dev credentials only: production
-- creates the same roles and schemas through its own provisioning, with
-- passwords from the secret manager.
--
-- One block per service: its own role, its own schema, and no access to
-- anyone else's (references/layout.md §8).

-- Nobody gets the public schema by default.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- api: auth and sessions.
CREATE ROLE api LOGIN PASSWORD 'api';
CREATE SCHEMA api AUTHORIZATION api;
ALTER ROLE api SET search_path = api;

-- orders
CREATE ROLE orders LOGIN PASSWORD 'orders';
CREATE SCHEMA orders AUTHORIZATION orders;
ALTER ROLE orders SET search_path = orders;
