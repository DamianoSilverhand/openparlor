-- Profiles belong to the devices that hold one of their keys. Each device gets its own key (only a hash is kept), so a
-- profile can be used on a new phone without signing the old one out. An optional PIN lets the owner unlock it on another
-- device; wrong PINs are counted and lock the profile for a few minutes.
CREATE TABLE profile_keys (
  key_hash   TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX profile_keys_profile ON profile_keys (profile_id);
ALTER TABLE profiles ADD COLUMN pin_hash TEXT;
ALTER TABLE profiles ADD COLUMN pin_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN pin_locked_until TEXT;
