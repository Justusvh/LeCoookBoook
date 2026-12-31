CREATE TABLE IF NOT EXISTS cookbook_catalog (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL CHECK (revision > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object')
);

INSERT INTO cookbook_catalog (revision, settings)
VALUES (1, '{}') ON CONFLICT DO NOTHING;

ALTER TABLE cookbook_catalog ADD COLUMN IF NOT EXISTS delta_floor bigint;
ALTER TABLE cookbook_catalog ADD COLUMN IF NOT EXISTS settings_version bigint;
UPDATE cookbook_catalog SET delta_floor = revision, settings_version = revision WHERE delta_floor IS NULL;
ALTER TABLE cookbook_catalog ALTER COLUMN delta_floor SET DEFAULT 1;
ALTER TABLE cookbook_catalog ALTER COLUMN settings_version SET DEFAULT 1;
ALTER TABLE cookbook_catalog ALTER COLUMN delta_floor SET NOT NULL;
ALTER TABLE cookbook_catalog ALTER COLUMN settings_version SET NOT NULL;

CREATE OR REPLACE FUNCTION cookbook_version_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.settings IS DISTINCT FROM OLD.settings THEN
    NEW.settings_version := NEW.revision;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cookbook_version_settings ON cookbook_catalog;
CREATE TRIGGER cookbook_version_settings BEFORE UPDATE OF settings ON cookbook_catalog
FOR EACH ROW EXECUTE FUNCTION cookbook_version_settings();

CREATE TABLE IF NOT EXISTS cookbook_recipes (
  id text PRIMARY KEY,
  creation_version bigint NOT NULL CHECK (creation_version > 0),
  content_version bigint NOT NULL CHECK (content_version > 0),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  creator_sub text,
  author_email text,
  legacy_rating numeric CHECK (legacy_rating BETWEEN 0 AND 5),
  legacy_rating_count integer NOT NULL DEFAULT 0 CHECK (legacy_rating_count >= 0),
  vote_sum bigint NOT NULL DEFAULT 0 CHECK (vote_sum >= 0),
  vote_count integer NOT NULL DEFAULT 0 CHECK (vote_count >= 0)
);

CREATE INDEX IF NOT EXISTS cookbook_recipes_by_creator
ON cookbook_recipes (creator_sub, id) WHERE creator_sub IS NOT NULL;

ALTER TABLE cookbook_recipes ADD COLUMN IF NOT EXISTS legacy_author_fallback boolean NOT NULL DEFAULT false;
ALTER TABLE cookbook_recipes ADD COLUMN IF NOT EXISTS catalog_version bigint CHECK (catalog_version > 0);
ALTER TABLE cookbook_recipes ADD COLUMN IF NOT EXISTS st_lucia boolean NOT NULL DEFAULT false;
ALTER TABLE cookbook_recipes ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE cookbook_recipes ALTER COLUMN created_at SET DEFAULT now();

CREATE INDEX IF NOT EXISTS cookbook_recipes_st_lucia
ON cookbook_recipes (id) WHERE st_lucia;

CREATE INDEX IF NOT EXISTS cookbook_recipes_by_version
ON cookbook_recipes ((GREATEST(content_version, catalog_version)));

CREATE INDEX IF NOT EXISTS cookbook_recipes_by_legacy_author
ON cookbook_recipes (author_email, id) WHERE creator_sub IS NULL AND legacy_author_fallback;

CREATE TABLE IF NOT EXISTS cookbook_recipe_deletions (
  id text PRIMARY KEY,
  revision bigint NOT NULL CHECK (revision > 0)
);

CREATE INDEX IF NOT EXISTS cookbook_recipe_deletions_by_version ON cookbook_recipe_deletions (revision);

CREATE OR REPLACE FUNCTION cookbook_record_recipe_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  deletion_revision bigint;
BEGIN
  -- Recipe writers lock the catalog and advance its revision after the deletion.
  SELECT revision + 1 INTO STRICT deletion_revision FROM cookbook_catalog WHERE singleton;
  INSERT INTO cookbook_recipe_deletions (id, revision) VALUES (OLD.id, deletion_revision)
  ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision;
  -- Keep more history than the API's 250-revision delta window.
  DELETE FROM cookbook_recipe_deletions WHERE revision <= deletion_revision - 1000;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS cookbook_record_recipe_deletion ON cookbook_recipes;
CREATE TRIGGER cookbook_record_recipe_deletion BEFORE DELETE ON cookbook_recipes
FOR EACH ROW EXECUTE FUNCTION cookbook_record_recipe_deletion();

CREATE TABLE IF NOT EXISTS cookbook_ratings (
  recipe_id text NOT NULL REFERENCES cookbook_recipes (id) ON DELETE CASCADE,
  voter_sub text NOT NULL,
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  PRIMARY KEY (recipe_id, voter_sub)
);

CREATE INDEX IF NOT EXISTS cookbook_ratings_by_voter
ON cookbook_ratings (voter_sub, recipe_id) INCLUDE (stars);

CREATE TABLE IF NOT EXISTS cookbook_recipe_cooks (
  recipe_id text NOT NULL REFERENCES cookbook_recipes (id) ON DELETE CASCADE,
  subject text NOT NULL,
  cooked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recipe_id, subject)
);

CREATE TABLE IF NOT EXISTS cookbook_write_receipts (
  actor_sub text NOT NULL,
  save_id text NOT NULL,
  recipe_id text NOT NULL,
  recipe_generation bigint NOT NULL,
  operation text NOT NULL CHECK (operation IN ('create', 'update', 'remove')),
  request_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_sub, save_id)
);

CREATE INDEX IF NOT EXISTS cookbook_write_receipts_by_age
ON cookbook_write_receipts (created_at);

CREATE TABLE IF NOT EXISTS cookbook_meal_plans (
  subject text NOT NULL,
  collection text NOT NULL CHECK (collection IN ('family', 'st-lucia')),
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject, collection, id)
);

-- Main checklist, current planner draft and individual plan checklists have
-- independent versions so shopping never invalidates a named plan edit.
CREATE TABLE IF NOT EXISTS cookbook_planning_state (
  subject text NOT NULL,
  collection text NOT NULL CHECK (collection IN ('family', 'st-lucia')),
  slot text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  PRIMARY KEY (subject, collection, slot)
);

CREATE TABLE IF NOT EXISTS cookbook_plan_calendars (
  subject text PRIMARY KEY,
  calendar_id text NOT NULL
);

CREATE TABLE IF NOT EXISTS cookbook_preferences (
  subject text PRIMARY KEY,
  preferences jsonb CHECK (jsonb_typeof(preferences) = 'object')
);

CREATE TABLE IF NOT EXISTS cookbook_legacy_preferences (
  subject_digest text PRIMARY KEY CHECK (subject_digest ~ '^[A-Za-z0-9_-]{43}$'),
  preferences jsonb NOT NULL CHECK (jsonb_typeof(preferences) = 'object')
);

CREATE TABLE IF NOT EXISTS cookbook_auth_records (
  kind text NOT NULL,
  token_digest text NOT NULL,
  value jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (kind, token_digest)
);

CREATE INDEX IF NOT EXISTS cookbook_auth_records_by_expiration
ON cookbook_auth_records (expires_at);

CREATE TABLE IF NOT EXISTS cookbook_signed_in_accounts (
  subject text PRIMARY KEY,
  email text NOT NULL,
  authoritative boolean NOT NULL,
  signed_in_at timestamptz NOT NULL
);

CREATE OR REPLACE FUNCTION cookbook_contributor_id(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT translate(encode(sha256(convert_to('cookbook-contributor:' || $1, 'UTF8')), 'base64'), '+/=', '-_');
$$;

CREATE INDEX IF NOT EXISTS cookbook_signed_in_accounts_by_contributor_id
ON cookbook_signed_in_accounts (cookbook_contributor_id(subject));

CREATE OR REPLACE FUNCTION cookbook_remember_sign_in() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO cookbook_signed_in_accounts (subject, email, authoritative, signed_in_at)
  VALUES (NEW.value->'identity'->>'sub', NEW.value->'identity'->>'email',
          COALESCE(NEW.value->'identity'->'authoritative' = 'true'::jsonb, false),
          to_timestamp((NEW.value->>'signedInAt')::double precision / 1000))
  ON CONFLICT (subject) DO UPDATE SET email = EXCLUDED.email, authoritative = EXCLUDED.authoritative,
    signed_in_at = EXCLUDED.signed_in_at
  WHERE EXCLUDED.signed_in_at >= cookbook_signed_in_accounts.signed_in_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cookbook_remember_sign_in ON cookbook_auth_records;
CREATE TRIGGER cookbook_remember_sign_in AFTER INSERT ON cookbook_auth_records
FOR EACH ROW WHEN (NEW.kind = 'session') EXECUTE FUNCTION cookbook_remember_sign_in();

-- Backfill sign-ins from sessions that still exist when this migration runs.
INSERT INTO cookbook_signed_in_accounts (subject, email, authoritative, signed_in_at)
SELECT DISTINCT ON (subject) value->'identity'->>'sub' AS subject, value->'identity'->>'email',
       COALESCE(value->'identity'->'authoritative' = 'true'::jsonb, false),
       to_timestamp((value->>'signedInAt')::double precision / 1000) AS signed_in_at
FROM cookbook_auth_records WHERE kind = 'session'
ORDER BY subject, signed_in_at DESC
ON CONFLICT (subject) DO UPDATE SET email = EXCLUDED.email, authoritative = EXCLUDED.authoritative,
  signed_in_at = EXCLUDED.signed_in_at
WHERE EXCLUDED.signed_in_at > cookbook_signed_in_accounts.signed_in_at;

CREATE TABLE IF NOT EXISTS cookbook_contributors (
  subject text PRIMARY KEY,
  email text NOT NULL,
  authoritative boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS cookbook_contributors_by_email
ON cookbook_contributors (lower(email));

CREATE TABLE IF NOT EXISTS cookbook_visitors (
  id uuid PRIMARY KEY,
  last_visited timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cookbook_visitors
ADD COLUMN IF NOT EXISTS last_visited timestamptz NOT NULL DEFAULT now();
