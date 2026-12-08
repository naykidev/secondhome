import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

/** Service-role client. Lives only inside edge functions, never in the app. */
export const admin: SupabaseClient = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

/** The signed-in caller, verified from their access token, or null. */
export async function callerId(req: Request): Promise<string | null> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  return error || !data.user ? null : data.user.id;
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });
