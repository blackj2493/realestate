/**
 * Search together, server side. Service role on purpose: the tables have no client grants
 * (migration 187). Every function takes a user id that the CALLER read from the session.
 */
import "server-only";
import { randomBytes } from "crypto";
import { getServiceRoleClient } from "@/lib/supabase/client";
import { invitePath, isInviteToken, mergePartnerHomes, type MemberRow, type SavedRow, type SearchGroupResponse } from "./model";

export async function loadSearchGroup(userId: string): Promise<SearchGroupResponse> {
  const sb = getServiceRoleClient();
  const mine = await sb.from("search_group_members").select("group_id").eq("user_id", userId).maybeSingle();
  if (mine.error) throw new Error(mine.error.message);
  if (!mine.data) return { group: null, homes: [] };
  const groupId = mine.data.group_id as string;

  const [group, members] = await Promise.all([
    sb.from("search_groups").select("invite_token, invite_expires_at").eq("id", groupId).maybeSingle(),
    sb.from("search_group_members").select("user_id, display_name").eq("group_id", groupId).order("slot"),
  ]);
  if (group.error || members.error) throw new Error((group.error ?? members.error)!.message);
  const people = (members.data ?? []) as MemberRow[];
  const others = people.filter((m) => m.user_id !== userId);
  const token = group.data?.invite_token as string | null | undefined;
  const open = token && new Date(group.data!.invite_expires_at as string) > new Date();

  let rows: SavedRow[] = [];
  if (others.length > 0) {
    const saved = await sb
      .from("watchlist")
      .select("user_id, listing_key, address, city, thumb, list_price")
      .in("user_id", others.map((o) => o.user_id))
      .order("created_at", { ascending: false })
      .limit(400);
    if (saved.error) throw new Error(saved.error.message);
    rows = (saved.data ?? []) as SavedRow[];
  }

  return {
    group: {
      others: others.map((o) => o.display_name),
      myName: people.find((m) => m.user_id === userId)?.display_name ?? "",
      invitePath: open ? invitePath(token) : null,
    },
    homes: mergePartnerHomes(rows, people, userId),
  };
}

async function call(fn: string, args: Record<string, unknown>): Promise<string> {
  const { data, error } = await getServiceRoleClient().rpc(fn, args);
  if (error) throw new Error(error.message);
  return typeof data === "string" ? data : "ok";
}

export const createInvite = (userId: string, name: string) =>
  call("search_group_invite", { p_user: userId, p_name: name, p_token: randomBytes(18).toString("base64url") });
export const joinGroup = (userId: string, name: string, token: string) =>
  call("search_group_join", { p_user: userId, p_name: name, p_token: token });
export const leaveGroup = (userId: string) => call("search_group_leave", { p_user: userId });

/** Who sent an invite that still works. Null = used, expired or never existed. */
export async function inviterName(token: string): Promise<string | null> {
  if (!isInviteToken(token)) return null;
  const sb = getServiceRoleClient();
  const { data } = await sb
    .from("search_groups")
    .select("id, invited_by")
    .eq("invite_token", token)
    .gt("invite_expires_at", new Date().toISOString())
    .maybeSingle();
  if (!data?.invited_by) return null;
  const m = await sb.from("search_group_members").select("display_name").eq("group_id", data.id).eq("user_id", data.invited_by).maybeSingle();
  return (m.data?.display_name as string | undefined) ?? null;
}
