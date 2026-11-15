-- migrate:up

-- WebAuthn passkeys (YubiKeys and platform authenticators) as an alternative
-- login method next to the Telegram magic link. Registration happens in the
-- settings modal while signed in; login is username-less (discoverable /
-- resident credentials), so the credential_id alone identifies the user.
--
-- Ported from freedom-vision's 20261109133000 migration, with two adaptations
-- for this codebase: the FK targets users(id) (surrogate bigint PK, not
-- telegram_id), and transports is a JSON-encoded TEXT column rather than TEXT[]
-- because the Neon HTTP driver serialises JS array params as JSON strings —
-- there is no array-parameter precedent anywhere in this repo to lean on.
--
-- public_key / counter / transports / backed_up / device_type mirror what
-- @simplewebauthn/server returns at registration and needs back at login
-- verification (counter is the authenticator-clone detection baseline).
CREATE TABLE IF NOT EXISTS public.user_passkeys (
  id             BIGSERIAL    PRIMARY KEY,
  user_id        BIGINT       NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  credential_id  TEXT         NOT NULL UNIQUE,  -- base64url, browser-supplied credential id
  public_key     TEXT         NOT NULL,         -- base64url COSE public key
  counter        BIGINT       NOT NULL DEFAULT 0,
  transports     TEXT         NOT NULL DEFAULT '[]',  -- JSON array of transport names
  device_type    TEXT         NOT NULL DEFAULT 'singleDevice',  -- singleDevice | multiDevice
  backed_up      BOOLEAN      NOT NULL DEFAULT FALSE,
  nickname       TEXT         NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  last_used_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_id ON public.user_passkeys (user_id);

-- Single-use, short-lived ceremony challenges. State lives in the DB (not an
-- HMAC + env secret) so no new env var is needed on any deploy target — the
-- sealed vault stays untouched.
-- user_id is NULL for login challenges: the user is not yet identified
-- (login is username-less — the assertion itself names the credential).
CREATE TABLE IF NOT EXISTS public.passkey_challenges (
  challenge     TEXT        PRIMARY KEY,  -- base64url random
  kind          TEXT        NOT NULL,     -- 'register' | 'login'
  user_id       BIGINT,                   -- set for register, NULL for login
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_passkey_challenges_expires_at ON public.passkey_challenges (expires_at);

-- migrate:down
DROP TABLE IF EXISTS public.passkey_challenges;
DROP TABLE IF EXISTS public.user_passkeys;
