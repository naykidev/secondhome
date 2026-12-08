import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { supabase } from './supabase';
import type { Circle, Emoji, Moment, Post, Profile, Role } from './types';

const BUCKET = 'moments';

async function userId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error('Not signed in');
  return data.user.id;
}

// ---------- Profile ----------
export async function getMyProfile(): Promise<Profile | null> {
  const id = await userId();
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveProfile(display_name: string, role: Role): Promise<Profile> {
  const id = await userId();
  const { data, error } = await supabase
    .from('profiles')
    .upsert({ id, display_name, role })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function savePushToken(token: string) {
  const id = await userId();
  await supabase.from('profiles').update({ expo_push_token: token }).eq('id', id);
}

// ---------- Circles ----------
export type CircleWithMembers = Circle & {
  members: { user_id: string; profile: Pick<Profile, 'id' | 'display_name' | 'role'> | null }[];
};

export async function getMyCircles(): Promise<CircleWithMembers[]> {
  const { data, error } = await supabase
    .from('circles')
    .select('*, members:circle_members(user_id, profile:profiles(id, display_name, role))')
    .order('created_at');
  if (error) throw error;
  return (data ?? []) as unknown as CircleWithMembers[];
}

export async function createCircle(name: string): Promise<Circle> {
  const { data, error } = await supabase.rpc('create_circle', { circle_name: name });
  if (error) throw error;
  return data as Circle;
}

export async function joinCircle(code: string): Promise<Circle> {
  const { data, error } = await supabase.rpc('join_circle', { code });
  if (error) throw error;
  return data as Circle;
}

export async function leaveCircle(circleId: string) {
  const id = await userId();
  const { error } = await supabase.from('circle_members').delete().match({ circle_id: circleId, user_id: id });
  if (error) throw error;
}

// ---------- Daily moment ----------
export async function getLatestMoment(): Promise<Moment | null> {
  const { data, error } = await supabase
    .from('daily_moments')
    .select('moment_date, fires_at')
    .order('moment_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// ---------- Posts ----------
export async function getMyPost(momentDate: string): Promise<Post | null> {
  const id = await userId();
  const posts = await getFeed(momentDate);
  return posts.find((p) => p.user_id === id) ?? null;
}

/** Posts the signed-in user can see for a day. RLS hides everyone else's until you post. */
export async function getFeed(momentDate: string, onlyUserIds?: string[]): Promise<Post[]> {
  let query = supabase
    .from('posts')
    .select('*, author:profiles(id, display_name, role), reactions(post_id, user_id, emoji)')
    .eq('moment_date', momentDate)
    .order('created_at', { ascending: false });
  if (onlyUserIds) query = query.in('user_id', onlyUserIds);

  const { data, error } = await query;
  if (error) throw error;
  const posts = (data ?? []) as unknown as Post[];
  if (!posts.length) return posts;

  const paths = posts.flatMap((p) => [p.back_path, p.front_path]);
  const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 60 * 60);
  const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return posts.map((p) => ({ ...p, backUrl: urlFor.get(p.back_path) ?? undefined, frontUrl: urlFor.get(p.front_path) ?? undefined }));
}

async function compress(uri: string): Promise<ArrayBuffer> {
  const context = ImageManipulator.manipulate(uri).resize({ width: 1080 });
  const image = await context.renderAsync();
  const result = await image.saveAsync({ compress: 0.75, format: SaveFormat.JPEG });
  const res = await fetch(result.uri);
  return res.arrayBuffer();
}

export async function postMoment(params: {
  momentDate: string;
  backUri: string | number;
  frontUri: string | number;
  caption?: string;
}): Promise<void> {
  const id = await userId();
  if (typeof params.backUri !== 'string' || typeof params.frontUri !== 'string') throw new Error('Take a photo first');
  const { backUri, frontUri } = params;
  const backPath = `${id}/${params.momentDate}-back.jpg`;
  const frontPath = `${id}/${params.momentDate}-front.jpg`;

  const [back, front] = await Promise.all([compress(backUri), compress(frontUri)]);
  const upload = (path: string, body: ArrayBuffer) =>
    supabase.storage.from(BUCKET).upload(path, body, { contentType: 'image/jpeg', upsert: true });
  const results = await Promise.all([upload(backPath, back), upload(frontPath, front)]);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;

  const { error } = await supabase.from('posts').insert({
    user_id: id,
    moment_date: params.momentDate,
    back_path: backPath,
    front_path: frontPath,
    caption: params.caption?.trim() || null,
  });
  if (error) throw error;
}

// ---------- Reactions & streaks ----------
export async function setReaction(postId: string, emoji: Emoji | null) {
  const id = await userId();
  if (emoji === null) {
    await supabase.from('reactions').delete().match({ post_id: postId, user_id: id });
    return;
  }
  const { error } = await supabase.from('reactions').upsert({ post_id: postId, user_id: id, emoji });
  if (error) throw error;
}

export async function getStreak(uid: string): Promise<number> {
  const { data } = await supabase.rpc('user_streak', { uid });
  return typeof data === 'number' ? data : 0;
}
