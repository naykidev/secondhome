// Publishes a draft post after checking both uploaded files on the server:
// owned by the caller, still a draft from today, real JPEGs under 5 MB, no EXIF/XMP.
import { admin, callerId, json } from '../_shared/clients.ts';
import { checkJpeg } from '../_shared/jpeg.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const me = await callerId(req);
  if (!me) return json({ error: 'Not signed in' }, 401);

  const { post_id } = await req.json().catch(() => ({}));
  if (typeof post_id !== 'string') return json({ error: 'post_id is required' }, 400);

  const { data: post } = await admin.from('posts').select('id, user_id, status').eq('id', post_id).maybeSingle();
  if (!post || post.user_id !== me) return json({ error: 'Post not found' }, 404);
  if (post.status !== 'draft') return json({ error: 'Post is already published' }, 409);

  const paths = { back: `${me}/${post_id}/back.jpg`, front: `${me}/${post_id}/front.jpg` };
  const sizes: Record<string, number> = {};
  for (const [kind, path] of Object.entries(paths)) {
    const { data: file, error } = await admin.storage.from('moments').download(path);
    if (error || !file) return json({ error: `The ${kind} photo has not finished uploading` }, 409);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = checkJpeg(bytes);
    if (!check.ok) {
      await admin.storage.from('moments').remove(Object.values(paths));
      return json({ error: `The ${kind} photo was rejected: ${check.reason}` }, 422);
    }
    sizes[kind] = bytes.length;
  }

  const { error } = await admin.rpc('publish_post', {
    target_post: post_id,
    back_bytes: sizes.back,
    front_bytes: sizes.front,
  });
  if (error) return json({ error: error.message }, 409);
  return json({ published: true });
});
