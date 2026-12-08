import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { supabase } from './supabase';
import type {
  Circle,
  Emoji,
  Invite,
  JoinResult,
  MemberRole,
  MemberStatus,
  Moment,
  Post,
  Profile,
  Role,
} from './types';

const BUCKET = 'moments';

async function userId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error('Not signed in');
  return data.user.id;
}

/** Turns an edge function failure into the message the function sent. */
async function functionError(error: unknown): Promise<Error> {
  const context = (error as { context?: Response }).context;
  if (context && typeof context.json === 'function') {
    const body = await context.json().catch(() => null);
    if (body?.error) return new Error(body.error);
  }
  return error instanceof Error ? error : new Error('Something went wrong');
}

// ---------- Profile & devices ----------
export async function getMyProfile(): Promise<Profile | null> {
  const id = await userId();
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveProfile(display_name: string, role: Role): Promise<Profile> {
  const id = await userId();
  const { data, error } = await supabase.from('profiles').upsert({ id, display_name, role }).select().single();
  if (error) throw error;
  return data;
}

/** Push tokens live in a private devices table; nobody else can read them. */
export async function savePushToken(token: string) {
  await supabase.rpc('register_device', { token, device_platform: Platform.OS });
}

export async function deleteAccount(): Promise<void> {
  const { error } = await supabase.functions.invoke('delete-account', { method: 'POST' });
  if (error) throw await functionError(error);
  await supabase.auth.signOut();
}

// ---------- Circles ----------
type MemberRow = {
  user_id: string;
  role: MemberRole;
  status: MemberStatus;
  profile: Pick<Profile, 'id' | 'display_name' | 'role'> | null;
};

export type CircleWithMembers = Circle & {
  /** Approved members, you included. */
  members: MemberRow[];
  /** Join requests waiting for approval (only filled in for owners and admins). */
  pending: MemberRow[];
  myRole: MemberRole | null;
  myStatus: MemberStatus | null;
};

export async function getMyCircles(): Promise<CircleWithMembers[]> {
  const me = await userId();
  const { data, error } = await supabase
    .from('circles')
    .select('id, name, owner_id, rows:circle_members(user_id, role, status, profile:profiles(id, display_name, role))')
    .order('created_at');
  if (error) throw error;
  return ((data ?? []) as unknown as (Circle & { rows: MemberRow[] })[]).map(({ rows, ...c }) => {
    const mine = rows.find((r) => r.user_id === me);
    return {
      ...c,
      members: rows.filter((r) => r.status === 'active'),
      pending: rows.filter((r) => r.status === 'pending' && r.user_id !== me),
      myRole: mine?.role ?? null,
      myStatus: mine?.status ?? null,
    };
  });
}

export async function createCircle(name: string): Promise<Circle> {
  const { data, error } = await supabase.rpc('create_circle', { circle_name: name });
  if (error) throw error;
  return data as Circle;
}

/** Makes a new invitation: an 8-character code (and a link token) valid for 7 days. */
export async function createInvite(circleId: string): Promise<Invite> {
  const { data, error } = await supabase.rpc('create_invitation', { target_circle: circleId }).single();
  if (error) throw error;
  return data as Invite;
}

/** Asks to join. The circle's owner or an admin has to approve the request. */
export async function joinCircle(code: string): Promise<JoinResult> {
  const { data, error } = await supabase.rpc('redeem_invitation', { code_or_token: code }).single();
  if (error) throw error;
  return data as JoinResult;
}

export async function respondToRequest(circleId: string, requesterId: string, approve: boolean) {
  const { error } = await supabase.rpc('respond_to_request', {
    target_circle: circleId,
    requester: requesterId,
    approve,
  });
  if (error) throw error;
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
type PostRow = Omit<Post, 'backUrl' | 'frontUrl'> & { photos: { kind: 'back' | 'front'; storage_path: string }[] };

/** Published posts the signed-in user can see for a day. The database hides family posts until you post. */
export async function getFeed(momentDate: string): Promise<Post[]> {
  const { data, error } = await supabase
    .from('posts')
    .select(
      'id, user_id, moment_date, caption, is_late, created_at, author:profiles(id, display_name, role), reactions(post_id, user_id, emoji), photos(kind, storage_path)',
    )
    .eq('moment_date', momentDate)
    .eq('status', 'published')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as unknown as PostRow[];
  if (!rows.length) return [];

  const paths = rows.flatMap((p) => p.photos.map((ph) => ph.storage_path));
  const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 10 * 60);
  const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return rows.map(({ photos, ...p }) => ({
    ...p,
    backUrl: urlFor.get(photos.find((ph) => ph.kind === 'back')?.storage_path ?? '') ?? undefined,
    frontUrl: urlFor.get(photos.find((ph) => ph.kind === 'front')?.storage_path ?? '') ?? undefined,
  }));
}

/** Resizes and re-encodes the photo, which also drops EXIF data such as GPS location. */
async function compress(uri: string): Promise<ArrayBuffer> {
  const context = ImageManipulator.manipulate(uri).resize({ width: 1440 });
  const image = await context.renderAsync();
  const result = await image.saveAsync({ compress: 0.75, format: SaveFormat.JPEG });
  const res = await fetch(result.uri);
  return res.arrayBuffer();
}

/**
 * Posting runs in three steps, each checked on the server:
 * start_post (eligibility, today's paths) → upload into the draft → finish-post (file checks, publish).
 */
export async function postMoment(params: {
  momentDate: string;
  backUri: string | number;
  frontUri: string | number;
  caption?: string;
}): Promise<void> {
  if (typeof params.backUri !== 'string' || typeof params.frontUri !== 'string') throw new Error('Take a photo first');
  const [back, front] = await Promise.all([compress(params.backUri), compress(params.frontUri)]);

  const { data: draft, error: startError } = await supabase
    .rpc('start_post', { post_caption: params.caption?.trim() || null })
    .single();
  if (startError) throw startError;
  const { post_id, back_path, front_path } = draft as { post_id: string; back_path: string; front_path: string };

  const upload = (path: string, body: ArrayBuffer) =>
    supabase.storage.from(BUCKET).upload(path, body, { contentType: 'image/jpeg', upsert: false });
  const results = await Promise.all([upload(back_path, back), upload(front_path, front)]);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;

  const { error } = await supabase.functions.invoke('finish-post', { body: { post_id } });
  if (error) throw await functionError(error);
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
