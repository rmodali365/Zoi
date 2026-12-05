import { supabase } from '@/lib/supabase';
import { getMyUserId } from '@/lib/auth';
import { User } from '@/types';

// Blocking and reporting — the two things App Store Guideline 1.2 requires of an app
// that hosts user-generated content.
//
// Blocking is MUTUAL and enforced in RLS, not here (migration 20261205200000). That
// matters for what this file does and doesn't do: there is no client-side filtering to
// write, because every read path already returns nothing for a blocked user. A list
// that filtered in JS would also be decorative, since profiles are readable by any
// authenticated user straight off the REST API.

export type ReportReason =
  | 'spam' | 'harassment' | 'hate' | 'nudity'
  | 'violence' | 'impersonation' | 'illegal' | 'other';

// Shown in the report sheet, in this order. Labels are what the user picks from;
// the keys are what the DB check constraint accepts.
export const REPORT_REASONS: { key: ReportReason; label: string }[] = [
  { key: 'harassment',    label: 'Harassment or bullying' },
  { key: 'hate',          label: 'Hate speech' },
  { key: 'nudity',        label: 'Nudity or sexual content' },
  { key: 'violence',      label: 'Violence or dangerous acts' },
  { key: 'spam',          label: 'Spam or scam' },
  { key: 'impersonation', label: 'Impersonation' },
  { key: 'illegal',       label: 'Illegal content' },
  { key: 'other',         label: 'Something else' },
];

// Block someone. A DB trigger severs the follow in both directions and drops any
// pending trip/experience invitations between the two, so there's nothing to clean up
// here — and no window where the block is recorded but the follow still stands.
export async function blockUser(userId: string): Promise<void> {
  const me = await getMyUserId();
  if (!me) throw new Error('Not signed in');
  if (me === userId) throw new Error('You cannot block yourself');

  const { error } = await supabase
    .from('blocks')
    .insert({ blocker_id: me, blocked_id: userId });
  // Already blocked is the desired end state, not a failure.
  if (error && error.code !== '23505') throw error;
}

export async function unblockUser(userId: string): Promise<void> {
  const me = await getMyUserId();
  if (!me) throw new Error('Not signed in');

  const { error } = await supabase
    .from('blocks')
    .delete()
    .eq('blocker_id', me)
    .eq('blocked_id', userId);
  if (error) throw error;
}

// The blocked list, for the "Blocked accounts" screen — without it a block would be
// permanent with no way back.
//
// Note this cannot embed `users`: the profiles policy hides exactly these rows from
// you, so an embed would return nulls. The service-role-free way to still show who
// you blocked is to read the ids here and the names via the definer `blocked_profiles`
// RPC, which is scoped to the caller's own blocks.
export async function getBlockedUsers(): Promise<User[]> {
  const { data, error } = await supabase.rpc('blocked_profiles');
  if (error) throw error;
  return (data ?? []) as User[];
}

export async function getBlockedIds(): Promise<string[]> {
  const me = await getMyUserId();
  if (!me) return [];

  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', me);
  if (error) throw error;
  return (data ?? []).map((r) => r.blocked_id as string);
}

export async function isUserBlocked(userId: string): Promise<boolean> {
  const ids = await getBlockedIds();
  return ids.includes(userId);
}

type ReportTarget =
  | { type: 'user'; userId: string }
  | { type: 'experience'; experienceId: string }
  | { type: 'trip'; tripId: string };

// File a report. Reports are private to their reporter (RLS) — the reported person can
// never see that they were reported, or by whom, which is what keeps reporting safe to
// use. There is no update or delete path by design: a retractable report would make the
// moderation record worthless.
export async function reportContent(
  target: ReportTarget,
  reason: ReportReason,
  detail?: string,
): Promise<void> {
  const me = await getMyUserId();
  if (!me) throw new Error('Not signed in');

  const { error } = await supabase.from('reports').insert({
    reporter_id: me,
    target_type: target.type,
    target_user_id: target.type === 'user' ? target.userId : null,
    target_experience_id: target.type === 'experience' ? target.experienceId : null,
    target_trip_id: target.type === 'trip' ? target.tripId : null,
    reason,
    detail: detail?.trim() || null,
  });
  if (error) throw error;
}
