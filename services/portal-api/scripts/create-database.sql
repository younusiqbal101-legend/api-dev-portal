-- Creates the portal database with the REQUIRED UTF8 encoding.
-- Run as a superuser:   psql -U postgres -f scripts/create-database.sql
-- Windows note: PostgreSQL on Windows defaults to WIN1252; TEMPLATE template0 + ENCODING 'UTF8' is required.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'portal') THEN
    CREATE ROLE portal LOGIN PASSWORD 'portal';   -- change the password outside local development
  END IF;
END $$;
DROP DATABASE IF EXISTS devportal;
CREATE DATABASE devportal WITH OWNER portal ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
