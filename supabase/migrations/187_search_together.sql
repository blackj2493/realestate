-- 187 — Search together: up to 4 accounts see the homes each other saved.
--
-- What it powers: the dashboard Watchlist ("Saved by Alex", "Alex saved this too") and the
-- /join/{token} invite page (lib/searchTogether). Each person keeps their own watchlist rows;
-- this only records WHO may see whose. No listing data is stored here.
--
-- One group per account (user_id UNIQUE). At most 4 people, held by the slot CHECK + UNIQUE,
-- so two people joining at once cannot make a fifth. An invite link works ONCE (the join
-- replaces the token) and expires after 7 days.
--
-- No client access: RLS is on with no policy and only service_role has grants. The API routes
-- take the user id from the session, never from the request. The functions are SECURITY INVOKER
-- and executable by service_role only.
--
-- Run: npx tsx scripts/admin/applyMigrationFiles.ts 187_search_together.sql
-- Reversible: DROP FUNCTION search_group_invite, search_group_join, search_group_leave;
--             DROP TABLE search_group_members, search_groups.

CREATE TABLE IF NOT EXISTS public.search_groups (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_token      text        UNIQUE CHECK (invite_token IS NULL OR length(invite_token) BETWEEN 20 AND 64),
  invite_expires_at timestamptz,
  invited_by        uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.search_group_members (
  group_id     uuid        NOT NULL REFERENCES public.search_groups(id) ON DELETE CASCADE,
  user_id      uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  slot         smallint    NOT NULL CHECK (slot BETWEEN 1 AND 4),
  display_name text        NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  joined_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, slot)
);

ALTER TABLE public.search_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_group_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.search_groups, public.search_group_members FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.search_groups, public.search_group_members TO service_role;

-- Make (or replace) the caller's invite link, creating the group on first use.
CREATE OR REPLACE FUNCTION public.search_group_invite(p_user uuid, p_name text, p_token text)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE g uuid;
BEGIN
  SELECT group_id INTO g FROM public.search_group_members WHERE user_id = p_user;
  IF g IS NULL THEN
    INSERT INTO public.search_groups DEFAULT VALUES RETURNING id INTO g;
    INSERT INTO public.search_group_members (group_id, user_id, slot, display_name) VALUES (g, p_user, 1, p_name);
  ELSIF (SELECT count(*) FROM public.search_group_members WHERE group_id = g) >= 4 THEN
    RETURN 'full';
  END IF;
  UPDATE public.search_groups
     SET invite_token = p_token, invite_expires_at = now() + interval '7 days', invited_by = p_user
   WHERE id = g;
  RETURN 'ok';
END $$;

-- Join by token. A caller who is alone in their own group moves; a caller who already searches
-- with someone must leave first, so no link can silently pull a person out of a group.
CREATE OR REPLACE FUNCTION public.search_group_join(p_user uuid, p_name text, p_token text)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE g uuid; mine uuid; s smallint;
BEGIN
  SELECT id INTO g FROM public.search_groups
   WHERE invite_token = p_token AND invite_expires_at > now() FOR UPDATE;
  IF g IS NULL THEN RETURN 'invalid'; END IF;
  SELECT group_id INTO mine FROM public.search_group_members WHERE user_id = p_user;
  IF mine = g THEN RETURN 'already'; END IF;
  IF mine IS NOT NULL AND (SELECT count(*) FROM public.search_group_members WHERE group_id = mine) > 1 THEN
    RETURN 'in_other_group';
  END IF;
  SELECT min(n) INTO s FROM generate_series(1, 4) n
   WHERE NOT EXISTS (SELECT 1 FROM public.search_group_members m WHERE m.group_id = g AND m.slot = n);
  IF s IS NULL THEN RETURN 'full'; END IF;
  IF mine IS NOT NULL THEN DELETE FROM public.search_groups WHERE id = mine; END IF;
  INSERT INTO public.search_group_members (group_id, user_id, slot, display_name) VALUES (g, p_user, s, p_name);
  UPDATE public.search_groups SET invite_token = NULL, invite_expires_at = NULL WHERE id = g;
  RETURN 'ok';
END $$;

-- Leave. The open invite dies with it (the person leaving may have sent it), and a group with
-- nobody left is removed.
CREATE OR REPLACE FUNCTION public.search_group_leave(p_user uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE g uuid;
BEGIN
  DELETE FROM public.search_group_members WHERE user_id = p_user RETURNING group_id INTO g;
  IF g IS NULL THEN RETURN; END IF;
  UPDATE public.search_groups SET invite_token = NULL, invite_expires_at = NULL WHERE id = g;
  DELETE FROM public.search_groups WHERE id = g
     AND NOT EXISTS (SELECT 1 FROM public.search_group_members WHERE group_id = g);
END $$;

REVOKE ALL ON FUNCTION public.search_group_invite(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_group_join(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_group_leave(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_group_invite(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.search_group_join(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.search_group_leave(uuid) TO service_role;

COMMENT ON TABLE public.search_groups IS
  'Search together (migration 187): accounts that see each other''s saved homes. Service-role only.';
