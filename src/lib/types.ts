export type Role = 'student' | 'parent' | 'family';

export type Profile = {
  id: string;
  display_name: string;
  role: Role;
  timezone: string;
  expo_push_token: string | null;
};

export type Circle = {
  id: string;
  name: string;
  student_id: string;
  invite_code: string;
};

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
  back_path: string;
  front_path: string;
  caption: string | null;
  is_late: boolean;
  created_at: string;
  author: Pick<Profile, 'id' | 'display_name' | 'role'>;
  reactions: Reaction[];
  backUrl?: string | number;
  frontUrl?: string | number;
};
