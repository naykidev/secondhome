// Deletes the caller's account: their photo files first (Postgres cannot reach storage),
// then hands each circle they own to the next member (or closes it if they were alone),
// then deletes the auth user, which cascades to profile, memberships, posts, photos,
// reactions, devices and invitation attempts.
import { admin, callerId, json } from '../_shared/clients.ts';

async function removeAllFiles(userId: string) {
  const bucket = admin.storage.from('moments');
  const { data: folders, error } = await bucket.list(userId, { limit: 1000 });
  if (error) throw error;
  for (const folder of folders ?? []) {
    const prefix = `${userId}/${folder.name}`;
    const { data: files } = await bucket.list(prefix, { limit: 100 });
    const paths = (files ?? []).map((f) => `${prefix}/${f.name}`);
    if (paths.length) {
      const { error: removeError } = await bucket.remove(paths);
      if (removeError) throw removeError;
    }
  }
}

async function handOverCircles(userId: string) {
  const { data: owned } = await admin.from('circles').select('id').eq('owner_id', userId);
  for (const { id } of owned ?? []) {
    const { data: next } = await admin
      .from('circle_members')
      .select('user_id, role, joined_at')
      .eq('circle_id', id)
      .eq('status', 'active')
      .neq('user_id', userId)
      .order('role', { ascending: true }) // 'admin' sorts before 'member'
      .order('joined_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!next) {
      await admin.from('circles').delete().eq('id', id);
      continue;
    }
    await admin.from('circle_members').update({ role: 'member' }).match({ circle_id: id, user_id: userId });
    await admin.from('circle_members').update({ role: 'owner' }).match({ circle_id: id, user_id: next.user_id });
    await admin.from('circles').update({ owner_id: next.user_id }).eq('id', id);
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const me = await callerId(req);
  if (!me) return json({ error: 'Not signed in' }, 401);

  try {
    await removeAllFiles(me);
    await handOverCircles(me);
    const { error } = await admin.auth.admin.deleteUser(me);
    if (error) throw error;
    return json({ deleted: true });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
