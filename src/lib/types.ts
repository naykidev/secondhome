export type Role = 'student' | 'parent' | 'family';

export type Profile = {
  id: string;
  display_name: string;
  role: Role;
  timezone: string;
};

export type Circle = {
  id: string;
  name: string;
  owner_id: string;
};

export type MemberRole = 'owner' | 'admin' | 'member';
export type MemberStatus = 'pending' | 'active' | 'removed';

export type Invite = { code: string; token: string; expires_at: string };
export type JoinResult = { circle_id: string | null; circle_name: string | null; status: 'pending' | 'active' | 'invalid' };

export type Moment = {
  moment_date: string;
  fires_at: string;
};

export const REACTIONS = ['❤️', '😂', '😮', '🥹', '👏', '🏠'] as const;
export type Emoji = (typeof REACTIONS)[number];

export type Reaction = { post_id: string; user_id: string; emoji: Emoji };

export type Post = {
  id: string;
  user_id: string;
  moment_date: string;
  caption: string | null;
  is_late: boolean;
  created_at: string;
  author: Pick<Profile, 'id' | 'display_name' | 'role'>;
  reactions: Reaction[];
  backUrl?: string | number;
  frontUrl?: string | number;
};
