import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Heading, Input, Muted } from '@/components/ui';
import { createCircle, getMyCircles, joinCircle, leaveCircle, type CircleWithMembers } from '@/lib/api';
import { useSession } from '@/lib/session';
import { APP_NAME, colors, radius } from '@/lib/theme';

// Students own one circle. Parents can join many (one per kid) with invite codes.
export default function Circles() {
  const { profile, signOut } = useSession();
  const [circles, setCircles] = useState<CircleWithMembers[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => getMyCircles().then(setCircles).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load]);

  const ownsCircle = circles.some((c) => c.student_id === profile?.id);
  const isStudent = profile?.role === 'student';

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      Alert.alert('Something went wrong', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function invite(c: CircleWithMembers) {
    Share.share({
      message: `Join my ${APP_NAME} circle so we can share one photo a day. Invite code: ${c.invite_code}`,
    });
  }

  function confirmLeave(c: CircleWithMembers) {
    Alert.alert(`Leave ${c.name}?`, 'You will stop seeing photos from this circle.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => run(() => leaveCircle(c.id)) },
    ]);
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
        <View style={styles.header}>
          <Heading>Circles</Heading>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Text style={styles.done}>Done</Text>
          </Pressable>
        </View>

        {circles.map((c) => (
          <View key={c.id} style={styles.card}>
            <View style={styles.cardTop}>
              <Text style={styles.cardTitle}>{c.name}</Text>
              <Pressable onPress={() => invite(c)} style={styles.code}>
                <Text style={styles.codeText}>{c.invite_code}</Text>
              </Pressable>
            </View>
            <View style={styles.members}>
              {c.members.map((m) => (
                <View key={m.user_id} style={styles.member}>
                  <Text style={styles.memberText}>
                    {m.profile?.display_name ?? 'Someone'}
                    {m.profile?.role === 'student' ? ' 🎓' : ''}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.row}>
              <Button title="Invite family" variant="ghost" onPress={() => invite(c)} style={{ flex: 1 }} />
              {c.student_id !== profile?.id && (
                <Button title="Leave" variant="ghost" onPress={() => confirmLeave(c)} style={{ flex: 1 }} />
              )}
            </View>
          </View>
        ))}

        {isStudent && !ownsCircle && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Create your circle</Text>
            <Muted style={{ marginBottom: 12 }}>You'll get a code to send to your parents and family.</Muted>
            <Button
              title="Create my circle"
              loading={busy}
              onPress={() => run(() => createCircle(`${profile?.display_name}'s circle`))}
            />
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{isStudent ? 'Join another circle' : 'Join a circle'}</Text>
          <Muted style={{ marginBottom: 12 }}>
            {isStudent
              ? 'Got a sibling in college too? Enter their code.'
              : 'Enter the code your student sent you. Have more than one kid in college? Join each of their circles.'}
          </Muted>
          <Input placeholder="ABC123" autoCapitalize="characters" value={code} onChangeText={setCode} maxLength={6} />
          <Button
            title="Join"
            loading={busy}
            disabled={code.trim().length < 6}
            onPress={() => run(async () => {
              await joinCircle(code);
              setCode('');
            })}
            style={{ marginTop: 10 }}
          />
        </View>

        <Button title="Sign out" variant="ghost" onPress={signOut} style={{ marginTop: 32 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  done: { fontSize: 17, fontWeight: '700', color: colors.accent },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: colors.line },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 18, fontWeight: '800', color: colors.ink, flex: 1 },
  code: { backgroundColor: colors.night, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.sm },
  codeText: { color: colors.glow, fontWeight: '800', letterSpacing: 2 },
  members: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 12 },
  member: { backgroundColor: colors.bg, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  memberText: { color: colors.ink, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 10 },
  section: { marginTop: 24 },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: colors.ink, marginBottom: 4 },
});
