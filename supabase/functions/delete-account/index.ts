// Pulls in Deno + Supabase Edge runtime type definitions (resolved by the Deno LSP).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Edge Function: delete the calling user's account and their data.
//
// Required by App Store Guideline 5.1.1(v) — an app offering account creation must
// let the user delete the account from inside the app. "Email us and we'll remove it"
// is not compliant.
//
// Why this is a function and not an RPC: deleting an auth user needs the service role
// (auth.admin), and the user's uploaded files have to be removed through the Storage
// API. Deleting rows from storage.objects in SQL would orphan the underlying objects.
//
// It takes NO user id. The account deleted is always the one the caller's JWT proves
// they are (`auth.getUser()`), so there is no parameter to tamper with — the same
// shape as match-contacts. verify_jwt is left at the default true, but note that is
// not an authorization check on its own (the anon key is a validly signed JWT, see
// #92 item 3): the getUser() call below is what actually gates this.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const BUCKETS = ['experience-photos', 'avatars'];

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Remove every object under `<uid>/` in one bucket. Storage has no recursive delete,
// so this lists and then removes by path, repeatedly — a prolific user can exceed one
// page, and a partial delete would leave their photos publicly fetchable forever.
//
// Always lists from offset 0, because each pass deletes what it just listed. Uploads
// are flat (`<uid>/<timestamp>-<n>.<ext>`, src/lib/storage.ts), but `list` also
// returns sub-FOLDER placeholders as entries with a null id, and `remove` cannot
// delete those — so they are filtered out. Without that, a folder would be listed
// forever, removed never, and this would spin.
async function emptyUserFolder(
  admin: ReturnType<typeof createClient>,
  bucket: string,
  uid: string,
): Promise<number> {
  let removed = 0;

  for (;;) {
    const { data: entries, error } = await admin.storage
      .from(bucket)
      .list(uid, { limit: 100 });
    if (error) throw new Error(`list ${bucket}: ${error.message}`);

    const files = (entries ?? []).filter((e) => e.id !== null);
    if (files.length === 0) break;

    const { error: rmError } = await admin.storage
      .from(bucket)
      .remove(files.map((f) => `${uid}/${f.name}`));
    if (rmError) throw new Error(`remove ${bucket}: ${rmError.message}`);
    removed += files.length;

    if (files.length < 100) break;
  }

  return removed;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    // The only identity that matters. No body is read at all.
    const caller = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);

    const uid = user.id;
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // 1. Hand off content that outlives them, BEFORE the cascade can take it:
    //    collaborative trips they own, and authorship of posts other people ranked
    //    or that sit in surviving itineraries. See 20261204010000_account_deletion.
    const { data: transferred, error: transferError } = await admin
      .rpc('transfer_account_content', { p_user: uid });
    if (transferError) return json({ error: `transfer: ${transferError.message}` }, 500);

    // 2. Their uploaded files. Done before the user row goes: if this fails we still
    //    have an account to retry against, whereas an orphaned folder after a
    //    successful delete has no owner left to attribute it to.
    let filesRemoved = 0;
    for (const bucket of BUCKETS) {
      filesRemoved += await emptyUserFolder(admin, bucket, uid);
    }

    // 3. The account. public.users cascades from auth.users, and from there every
    //    remaining FK cascades: rankings (whose cleanup trigger then prunes or
    //    re-plans the posts they leave behind), participants, follows, saves,
    //    notifications, device tokens, and anything still authored by them.
    const { error: deleteError } = await admin.auth.admin.deleteUser(uid);
    if (deleteError) return json({ error: `delete: ${deleteError.message}` }, 500);

    return json({ deleted: true, files_removed: filesRemoved, ...(transferred ?? {}) });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
