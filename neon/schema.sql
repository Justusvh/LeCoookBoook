CREATE TABLE IF NOT EXISTS cookbook_catalog (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL CHECK (revision > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object')
);

INSERT INTO cookbook_catalog (revision, settings)
VALUES (1, '{}') ON CONFLICT DO NOTHING;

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

CREATE INDEX IF NOT EXISTS cookbook_recipes_by_legacy_author
ON cookbook_recipes (author_email, id) WHERE creator_sub IS NULL AND legacy_author_fallback;

CREATE TABLE IF NOT EXISTS cookbook_ratings (
  recipe_id text NOT NULL REFERENCES cookbook_recipes (id) ON DELETE CASCADE,
  voter_sub text NOT NULL,
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  PRIMARY KEY (recipe_id, voter_sub)
);

CREATE INDEX IF NOT EXISTS cookbook_ratings_by_voter
ON cookbook_ratings (voter_sub, recipe_id) INCLUDE (stars);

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

CREATE TABLE IF NOT EXISTS cookbook_contributors (
  subject text PRIMARY KEY,
  email text NOT NULL,
  authoritative boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS cookbook_contributors_by_email
ON cookbook_contributors (lower(email));

CREATE TABLE IF NOT EXISTS cookbook_visitors (
  id uuid PRIMARY KEY
);
