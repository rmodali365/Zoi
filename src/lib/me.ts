import { supabase } from '@/lib/supabase';
import { User, RankedExperience, Trip } from '@/types';
import { getJoinedTripIds } from '@/lib/tripMembers';
import { getMyRankedList } from '@/lib/rankings';
import { USER_COLUMNS } from '@/lib/users';

// Current-user data fetchers, shared by My List + Profile so they hit the same
// React Query cache entries (qk.myExperiences / qk.myTrips / qk.myProfile).

// Your ranked list = your rankings, best first, each with the shared post it
// belongs to. Planned trip stops have no ranking, so they can't appear here —
// the old `status = 'ranked'` filter is now structural.
export async function getMyExperiences(): Promise<RankedExperience[]> {
  return getMyRankedList();
}

// Trips you own PLUS trips you've joined (#67) — a shared trip is as much yours
// as one you created, so it belongs in the same list. `or` needs the joined ids
// inline, so they're fetched first.
export async function getMyTrips(): Promise<Trip[]> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const joined = await getJoinedTripIds();
  // The owner is embedded because a joined trip may belong to someone else — the
  // trip card credits whoever created it. FK named: trips now reaches users two
  // ways (owner + the many-to-many through trip_members).
  let query = supabase
    .from('trips')
    .select('*, user:users!trips_user_id_fkey(id, name, handle, avatar_url)');
  query = joined.length > 0
    ? query.or(`user_id.eq.${user.id},id.in.(${joined.join(',')})`)
    : query.eq('user_id', user.id);

  const { data } = await query.order('created_at', { ascending: false });
  return (data ?? []) as Trip[];
}

// Throws when the read fails, rather than collapsing a failure into `null`: a
// null profile is a legitimate state (no row yet, pre-SetupProfile), so folding
// errors into it made a database permission error render as the placeholder
// header — "Your Name", "@handle", silhouette avatar — and read as a UI
// regression. Callers distinguish the two and report the failure (cf. 5dcf776).
export async function getMyProfile(): Promise<User | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase.from('users').select(USER_COLUMNS).eq('id', user.id).maybeSingle();
  if (error) throw error;
  return (data as User) ?? null;
}
