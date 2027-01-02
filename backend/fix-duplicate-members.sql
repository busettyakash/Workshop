-- Fix duplicate workspace membership rows.
--
-- A member can have more than one row in the same workspace. Old rows store the
-- owner as an email, new rows store the owner's user id, and the unique key
-- (workspace_owner_id, member_email) sees these as different rows.
-- "Remove member" used to delete one row only, so the member kept access.
--
-- Step 1 shows the duplicates. Step 2 keeps the newest row of each pair.
-- Run this in the InsForge SQL editor.

-- 1. PREVIEW: members with more than one row in the same workspace
WITH keyed AS (
  SELECT wm.id,
         LOWER(wm.member_email) AS email,
         LOWER(COALESCE(
           (SELECT p.user_id::text
              FROM public.shop_profiles p
             WHERE p.user_id::text = wm.workspace_owner_id
                OR LOWER(p.email) = LOWER(wm.workspace_owner_id)
             LIMIT 1),
           wm.workspace_owner_id::text)) AS owner_key
  FROM public.workspace_members wm
)
SELECT owner_key, email, COUNT(*) AS rows
FROM keyed
GROUP BY owner_key, email
HAVING COUNT(*) > 1
ORDER BY rows DESC;

-- 2. DELETE the older rows, keep one row per (workspace, email)
WITH keyed AS (
  SELECT wm.ctid,
         LOWER(wm.member_email) AS email,
         LOWER(COALESCE(
           (SELECT p.user_id::text
              FROM public.shop_profiles p
             WHERE p.user_id::text = wm.workspace_owner_id
                OR LOWER(p.email) = LOWER(wm.workspace_owner_id)
             LIMIT 1),
           wm.workspace_owner_id::text)) AS owner_key,
         wm.created_at
  FROM public.workspace_members wm
),
ranked AS (
  SELECT ctid,
         ROW_NUMBER() OVER (
           PARTITION BY email, owner_key
           ORDER BY created_at DESC NULLS LAST, ctid DESC
         ) AS rn
  FROM keyed
)
DELETE FROM public.workspace_members wm
USING ranked r
WHERE wm.ctid = r.ctid
  AND r.rn > 1;

-- 3. CHECK: this must return no rows
WITH keyed AS (
  SELECT LOWER(wm.member_email) AS email,
         LOWER(COALESCE(
           (SELECT p.user_id::text
              FROM public.shop_profiles p
             WHERE p.user_id::text = wm.workspace_owner_id
                OR LOWER(p.email) = LOWER(wm.workspace_owner_id)
             LIMIT 1),
           wm.workspace_owner_id::text)) AS owner_key
  FROM public.workspace_members wm
)
SELECT owner_key, email, COUNT(*) AS rows
FROM keyed
GROUP BY owner_key, email
HAVING COUNT(*) > 1;
