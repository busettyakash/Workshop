-- Run this once in the InsForge SQL editor.
-- It adds the table that blocks a removed member from signing in.
-- His products, bills and other data are not touched.

CREATE TABLE IF NOT EXISTS removed_members (
  email      TEXT PRIMARY KEY,
  removed_at TIMESTAMPTZ DEFAULT NOW()
);

-- Check the result.
SELECT * FROM removed_members ORDER BY removed_at DESC LIMIT 20;
