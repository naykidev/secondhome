// In-memory sample family used when no Supabase keys are set, so the app can be tried right away.
// "You" are a parent with two kids in college: Jordan and Maya. Mom is in both circles.
import { demoImages as img } from './demoImages';
import type { Circle, Emoji, Moment, Post, Profile, Reaction, Role } from './types';



export const DEMO_PHOTOS = { back: img.kitchen, front: img.you };

const ME = 'demo-you';
type Person = Pick<Profile, 'id' | 'display_name' | 'role'>;
const people: Record<string, Person> = {
  [ME]: { id: ME, display_name: 'You', role: 'parent' },
  jordan: { id: 'jordan', display_name: 'Jordan', role: 'student' },
  maya: { id: 'maya', display_name: 'Maya', role: 'student' },
  mom: { id: 'mom', display_name: 'Mom', role: 'parent' },
};

export type CircleWithMembers = Circle & {
  members: { user_id: string; profile: Person | null }[];
};

function makeCircle(id: string, name: string, student: string, code: string, members: string[]): CircleWithMembers {
  return {
    id,
    name,
    student_id: student,
    invite_code: code,
    members: members.map((m) => ({ user_id: m, profile: people[m] })),
  };
}

const sleep = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

let state = fresh();

function fresh() {
  const firesAt = new Date(Date.now() - 40 * 1000).toISOString(); // the ping went off 40 seconds ago
  const date = today();
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60 * 1000).toISOString();
  const post = (
    id: string,
    user: string,
    back: string,
    front: string,
    caption: string | null,
    created: string,
    reactions: [string, Emoji][],
    late = false,
  ): Post => ({
    id,
    user_id: user,
    moment_date: date,
    back_path: '',
    front_path: '',
    caption,
    is_late: late,
    created_at: created,
    author: people[user],
    reactions: reactions.map(([u, emoji]): Reaction => ({ post_id: id, user_id: u, emoji })),
    backUrl: back,
    frontUrl: front,
  });

  return {
    profile: { id: ME, display_name: 'You', role: 'parent' as Role, timezone: 'America/Chicago', expo_push_token: null } as Profile,
    moment: { moment_date: date, fires_at: firesAt } as Moment,
    circles: [
      makeCircle('c-jordan', "Jordan's circle", 'jordan', 'JRD4K2', [ME, 'jordan', 'mom']),
      makeCircle('c-maya', "Maya's circle", 'maya', 'MYA7Q9', [ME, 'maya', 'mom']),
    ],
    posts: [
      post('p1', 'jordan', img.library, img.jordan, 'Midterm szn 📚', minutesAgo(0.5), [['mom', '❤️']]),
      post('p2', 'mom', img.dog, img.mom, 'Biscuit says hi', minutesAgo(0.3), [['jordan', '🥹'], ['maya', '🥹']]),
      post('p3', 'maya', img.quad, img.maya, null, minutesAgo(0.1), [['mom', '👏']]),
    ] as Post[],
    myPost: null as Post | null,
    streak: 4,
  };
}

export function resetDemo() {
  state = fresh();
}

export async function getMyProfile(): Promise<Profile | null> {
  return state.profile;
}

export async function saveProfile(display_name: string, role: Role): Promise<Profile> {
  state.profile = { ...state.profile, display_name, role };
  return state.profile;
}

export async function savePushToken(_token: string) {}

export async function getMyCircles(): Promise<CircleWithMembers[]> {
  await sleep();
  return state.circles;
}

export async function createCircle(name: string): Promise<Circle> {
  const c = makeCircle(`c-${Date.now()}`, name, ME, 'NEW123', [ME]);
  state.circles = [...state.circles, c];
  return c;
}

export async function joinCircle(code: string): Promise<Circle> {
  await sleep();
  throw new Error(`No circle uses the code ${code.toUpperCase()} in this demo. Try it with a real account.`);
}

export async function leaveCircle(circleId: string) {
  state.circles = state.circles.filter((c) => c.id !== circleId);
}

export async function getLatestMoment(): Promise<Moment | null> {
  return state.moment;
}

export async function getFeed(_momentDate: string): Promise<Post[]> {
  await sleep();
  // Same rule as the real database: nothing from family until you post yours.
  if (!state.myPost) return [];
  const visibleIds = new Set(state.circles.flatMap((c) => c.members.map((m) => m.user_id)));
  return [state.myPost, ...state.posts.filter((p) => visibleIds.has(p.user_id))];
}

export async function postMoment(params: {
  momentDate: string;
  backUri: string | number;
  frontUri: string | number;
  caption?: string;
}): Promise<void> {
  await sleep(600);
  const late = Date.now() > new Date(state.moment.fires_at).getTime() + 2 * 60 * 1000;
  state.myPost = {
    id: 'mine',
    user_id: ME,
    moment_date: params.momentDate,
    back_path: '',
    front_path: '',
    caption: params.caption?.trim() || null,
    is_late: late,
    created_at: new Date().toISOString(),
    author: people[ME],
    reactions: [],
    backUrl: params.backUri,
    frontUrl: params.frontUri,
  };
  state.streak += 1;
  // A little life: Jordan reacts to your post a moment later.
  setTimeout(() => state.myPost?.reactions.push({ post_id: 'mine', user_id: 'jordan', emoji: '🏠' }), 4000);
}

export async function setReaction(postId: string, emoji: Emoji | null) {
  const all = state.myPost ? [state.myPost, ...state.posts] : state.posts;
  const post = all.find((p) => p.id === postId);
  if (!post) return;
  post.reactions = post.reactions.filter((r) => r.user_id !== ME);
  if (emoji) post.reactions.push({ post_id: postId, user_id: ME, emoji });
}

export async function getStreak(_uid: string): Promise<number> {
  return state.streak;
}
