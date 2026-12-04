// Shared description/classification for failed reads, so screens can report a
// failure instead of rendering it as empty content.
//
// Supabase rejects with a PostgrestError (code/message/details/hint) when the
// database refuses a query, and with a plain Error when the request never got
// there. Neither reaches the user by itself: the profile-blank incident cost a
// debugging round precisely because a column-level permission error arrived as
// `{ data: null, error }`, the error was dropped, and the UI drew its
// placeholder. Same reasoning as the LocationSearch fix (5dcf776).

// One-line cause for a console.warn — code first, since that's what identifies a
// grant/RLS problem at a glance.
export function describeError(err: unknown): string {
  const e = err as { code?: string; message?: string; details?: string; hint?: string } | null;
  const parts = [e?.code, e?.message ?? String(err), e?.details, e?.hint];
  return parts.filter(Boolean).join(' — ');
}

// Whether the server refused the request rather than failing to answer it. These
// mean the query shape no longer matches the grants/policies — not that the user
// has no data — so they get different copy from a connection failure:
//   42501     insufficient_privilege (RLS or a table/column-level revoke)
//   42703     undefined_column (what `select('*')` over a revoked column becomes)
//   PGRST301  PostgREST: JWT expired / not authorized
function isPermissionError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === '42501' || code === '42703' || code === 'PGRST301';
}

// User-facing copy for a failed read. Deliberately vague about the cause — the
// diagnosable detail belongs in the log via describeError — but never silent, and
// never phrased as "nothing here".
export function readFailureMessage(err: unknown): string {
  return isPermissionError(err)
    ? 'The server refused the request. Try again, or sign out and back in.'
    : 'Check your connection and try again.';
}

// HTTP status behind a failed Edge Function call. supabase-js wraps the response
// in a FunctionsHttpError, so the status can be on the error or on its context —
// 429 (a server-side rate limit) reads completely differently to the user from a
// network failure, and both arrive here as a thrown object.
export function httpStatusOf(err: unknown): number | undefined {
  const e = err as { status?: number; context?: { status?: number } } | null;
  return e?.status ?? e?.context?.status;
}
