-- Creates a dedicated test database alongside selvanta_dev so automated
-- Vitest integration tests never mutate local development data.
SELECT 'CREATE DATABASE selvanta_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'selvanta_test')\gexec
