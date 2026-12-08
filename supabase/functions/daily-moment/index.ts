// Supabase Edge Function (Deno). Call it every minute with pg_cron (see supabase/README.md).
//  1. If today's moment does not exist yet, pick a random time between 10:00 and 21:00 Central.
//  2. Once that time has passed and nobody has been notified, send one Expo push to everyone.
import { createClient } from 'npm:@supabase/supabase-js@2';

const TIME_ZONE = 'America/Chicago';
const WINDOW_START_HOUR = 10;
const WINDOW_END_HOUR = 21;

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

function localDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now); // YYYY-MM-DD
}

function offsetMinutes(date: Date): number {
  const local = new Date(date.toLocaleString('en-US', { timeZone: TIME_ZONE }));
  const utc = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
  return (local.getTime() - utc.getTime()) / 60000;
}

function randomFireTime(day: string): Date {
  const minutes =
    WINDOW_START_HOUR * 60 + Math.floor(Math.random() * (WINDOW_END_HOUR - WINDOW_START_HOUR) * 60);
  const midnightUtc = new Date(`${day}T00:00:00Z`);
  const offset = offsetMinutes(midnightUtc);
  return new Date(midnightUtc.getTime() + (minutes - offset) * 60000);
}

Deno.serve(async (req) => {
  // Only the scheduled job may run this: it sends a shared secret header.
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return new Response('Forbidden', { status: 403 });
  }

  const now = new Date();
  const today = localDate(now);

  let { data: moment } = await supabase
    .from('daily_moments')
    .select('*')
    .eq('moment_date', today)
    .maybeSingle();

  if (!moment) {
    const { data } = await supabase
      .from('daily_moments')
      .upsert({ moment_date: today, fires_at: randomFireTime(today).toISOString() }, { onConflict: 'moment_date', ignoreDuplicates: true })
      .select()
      .maybeSingle();
    moment = data;
  }

  if (!moment || moment.notified_at || new Date(moment.fires_at) > now) {
    return Response.json({ today, fires_at: moment?.fires_at, sent: 0 });
  }

  // Claim the send so two overlapping runs can't both notify.
  const { data: claimed } = await supabase
    .from('daily_moments')
    .update({ notified_at: now.toISOString() })
    .eq('moment_date', today)
    .is('notified_at', null)
    .select();
  if (!claimed?.length) return Response.json({ today, sent: 0 });

  const { data: devices } = await supabase
    .from('devices')
    .select('expo_push_token')
    .is('disabled_at', null);

  const messages = (devices ?? []).map((d) => ({
    to: d.expo_push_token,
    title: "💡 It's time to share your moment",
    body: 'You have 2 minutes to snap a photo for your family.',
    sound: 'default',
    data: { moment_date: today },
  }));

  for (let i = 0; i < messages.length; i += 100) {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messages.slice(i, i + 100)),
    });
  }

  return Response.json({ today, sent: messages.length });
});
