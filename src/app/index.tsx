import { Link, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PostCard } from '@/components/PostCard';
import { Button, Muted } from '@/components/ui';
import { getFeed, getLatestMoment, getMyCircles, getStreak, resetDemo, type CircleWithMembers } from '@/lib/api';
import { registerForPush } from '@/lib/notifications';
import { isDemo } from '@/lib/supabase';
import { useSession } from '@/lib/session';
import { APP_NAME, colors, radius } from '@/lib/theme';
import type { Moment, Post } from '@/lib/types';

export default function Today() {
  const { profile } = useSession();
  const myId = profile!.id;

  const [moment, setMoment] = useState<Moment | null>(null);
  const [circles, setCircles] = useState<CircleWithMembers[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [streak, setStreak] = useState(0);
  const [filter, setFilter] = useState<string | 'all'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const [m, c, s] = await Promise.all([getLatestMoment(), getMyCircles(), getStreak(myId)]);
    setMoment(m);
    setCircles(c.filter((x) => x.myStatus === 'active'));
    setStreak(s);
    setPosts(m ? await getFeed(m.moment_date) : []);
    setNow(Date.now());
  }, [myId]);

  useFocusEffect(
    useCallback(() => {
      load().catch(() => {});
    }, [load]),
  );

  useEffect(() => {
    registerForPush();
  }, []);

  async function refresh() {
    setRefreshing(true);
    await load().catch(() => {});
    setRefreshing(false);
  }

  const myPost = posts.find((p) => p.user_id === myId);
  const fired = moment ? new Date(moment.fires_at).getTime() <= now : false;

  const visible = useMemo(() => {
    if (filter === 'all') return posts;
    const circle = circles.find((c) => c.id === filter);
    const ids = new Set(circle?.members.map((m) => m.user_id));
    return posts.filter((p) => ids.has(p.user_id));
  }, [posts, filter, circles]);

  const familyNames = useMemo(() => {
    const names = new Map<string, string>();
    circles.forEach((c) =>
      c.members.forEach((m) => m.profile && m.user_id !== myId && names.set(m.user_id, m.profile.display_name)),
    );
    return [...names.values()];
  }, [circles, myId]);

  function openCamera() {
    if (!moment) return;
    router.push({ pathname: '/capture', params: { date: moment.moment_date, firesAt: moment.fires_at } });
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <Text style={styles.logo}>{APP_NAME}</Text>
        <View style={styles.topRight}>
          <View style={styles.streak}>
            <Text style={styles.streakText}>🔥 {streak}</Text>
          </View>
          <Link href="/circles" asChild>
            <Pressable style={styles.circleBtn} hitSlop={8}>
              <Text style={styles.circleBtnText}>Circles</Text>
            </Pressable>
          </Link>
        </View>
      </View>

      {isDemo && (
        <Pressable
          style={styles.demo}
          onPress={() => {
            resetDemo();
            load();
          }}
        >
          <Text style={styles.demoText}>Demo with a sample family · tap to restart</Text>
        </Pressable>
      )}

      {circles.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          <Chip label="Everyone" on={filter === 'all'} onPress={() => setFilter('all')} />
          {circles.map((c) => (
            <Chip key={c.id} label={c.name} on={filter === c.id} onPress={() => setFilter(c.id)} />
          ))}
        </ScrollView>
      )}

      <FlatList
        data={myPost ? visible : []}
        keyExtractor={(p) => p.id}
        renderItem={({ item }) => <PostCard post={item} myId={myId} />}
        contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}
        ListHeaderComponent={
          circles.length === 0 ? (
            <Panel title="Start with your family" body={profile?.role === 'student' ? 'Create your circle and send the invite code to your parents.' : 'Ask your student for their invite code. You can join a circle for each of your kids.'}>
              <Button title={profile?.role === 'student' ? 'Create my circle' : 'Join with a code'} onPress={() => router.push('/circles')} />
            </Panel>
          ) : !moment || !fired ? (
            <Panel
              title="Light's not on yet"
              body="Once a day, at a random time, everyone gets a ping at the same moment. You'll have 2 minutes to snap what you're up to."
            />
          ) : !myPost ? (
            <Panel
              title="It's time 💡"
              body={
                familyNames.length
                  ? `Share yours to see what ${listNames(familyNames)} posted today.`
                  : "Share yours to see your family's photos today."
              }
            >
              <Button title="Take my moment" onPress={openCamera} />
              <View style={styles.locked}>
                {[0, 1, 2].map((i) => (
                  <View key={i} style={styles.lockedTile}>
                    <Text style={{ fontSize: 22 }}>🔒</Text>
                  </View>
                ))}
              </View>
            </Panel>
          ) : visible.length <= 1 ? (
            <Muted style={{ textAlign: 'center', marginBottom: 16 }}>
              {"You're first today. Your family will see it when they post."}
            </Muted>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

function listNames(names: string[]) {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]}>
      <Text style={[styles.chipText, on && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

function Panel({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{title}</Text>
      <Muted style={{ marginBottom: children ? 16 : 0 }}>{body}</Muted>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  demo: { marginHorizontal: 16, marginBottom: 8, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.night, alignItems: 'center' },
  demoText: { color: colors.glow, fontWeight: '700', fontSize: 12 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  logo: { fontSize: 24, fontWeight: '900', color: colors.night, letterSpacing: -0.5 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  streak: { backgroundColor: '#FFE8D6', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  streakText: { fontWeight: '800', color: colors.accent },
  circleBtn: { backgroundColor: colors.night, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  circleBtnText: { color: '#fff', fontWeight: '700' },
  chips: { flexGrow: 0, flexShrink: 0, marginBottom: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontWeight: '700', color: colors.ink },
  panel: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: colors.line },
  panelTitle: { fontSize: 20, fontWeight: '800', color: colors.ink, marginBottom: 6 },
  locked: { flexDirection: 'row', gap: 8, marginTop: 16 },
  lockedTile: { flex: 1, aspectRatio: 3 / 4, borderRadius: radius.sm, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
});
