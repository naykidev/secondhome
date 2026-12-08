import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Heading, Input, Muted } from '@/components/ui';
import {
  createCircle,
  createInvite,
  deleteAccount,
  getMyCircles,
  joinCircle,
  leaveCircle,
  respondToRequest,
  type CircleWithMembers,
} from '@/lib/api';
import { useSession } from '@/lib/session';
import { APP_NAME, colors, radius } from '@/lib/theme';

// A student owns their circle. Parents can join many (one per kid) with invite codes,
// and the circle's owner approves every request.
export default function Circles() {
  const { profile, signOut } = useSession();
  const [circles, setCircles] = useState<CircleWithMembers[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});

  const load = useCallback(() => getMyCircles().then(setCircles).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load]);

  const active = circles.filter((c) => c.myStatus === 'active');
  const waiting = circles.filter((c) => c.myStatus === 'pending');
  const ownsCircle = active.some((c) => c.owner_id === profile?.id);
  const isStudent = profile?.role === 'student';

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      Alert.alert('Something went wrong', (e as Error).message);
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function invite(c: CircleWithMembers) {
    await run(async () => {
      const inv = await createInvite(c.id);
      setCodes((prev) => ({ ...prev, [c.id]: inv.code }));
      await Share.share({
        message: `Join my ${APP_NAME} circle so we can share one photo a day. Code: ${inv.code} (works for 7 days)`,
      }).catch(() => {});
    });
  }

  async function join() {
    await run(async () => {
      const result = await joinCircle(code);
      if (result.status === 'invalid') setNotice('That code is not valid or has expired. Ask for a new one.');
      else if (result.status === 'active') setNotice(`You're already in ${result.circle_name}.`);
      else setNotice(`Request sent. ${result.circle_name}'s owner needs to approve you.`);
      if (result.status !== 'invalid') setCode('');
    });
  }

  function confirmLeave(c: CircleWithMembers) {
    Alert.alert(`Leave ${c.name}?`, 'You will stop seeing photos from this circle.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => run(() => leaveCircle(c.id)) },
    ]);
  }

  function confirmDelete() {
    Alert.alert(
      'Delete your account?',
      'This permanently deletes your profile and every photo you shared. Circles you own pass to the next member.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete forever', style: 'destructive', onPress: () => run(deleteAccount) },
      ],
    );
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

        {active.map((c) => {
          const isAdmin = c.myRole === 'owner' || c.myRole === 'admin';
          const owner = c.members.find((m) => m.role === 'owner')?.profile?.display_name ?? 'the owner';
          return (
            <View key={c.id} style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.cardTitle}>{c.name}</Text>
                {codes[c.id] ? (
                  <View style={styles.code}>
                    <Text style={styles.codeText}>{codes[c.id]}</Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.members}>
                {c.members.map((m) => (
                  <View key={m.user_id} style={styles.member}>
                    <Text style={styles.memberText}>
                      {m.user_id === profile?.id ? 'You' : (m.profile?.display_name ?? 'Someone')}
                      {m.role === 'owner' ? ' 🎓' : ''}
                    </Text>
                  </View>
                ))}
              </View>

              {isAdmin && c.pending.length > 0 && (
                <View style={styles.requests}>
                  <Text style={styles.requestsTitle}>Asking to join</Text>
                  {c.pending.map((p) => (
                    <View key={p.user_id} style={styles.request}>
                      <Text style={styles.requestName}>{p.profile?.display_name ?? 'Someone'}</Text>
                      <Button
                        title="Decline"
                        variant="ghost"
                        onPress={() => run(() => respondToRequest(c.id, p.user_id, false))}
                        style={styles.smallBtn}
                      />
                      <Button
                        title="Approve"
                        onPress={() => run(() => respondToRequest(c.id, p.user_id, true))}
                        style={styles.smallBtn}
                      />
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.row}>
                {isAdmin ? (
                  <Button title="Invite family" variant="ghost" loading={busy} onPress={() => invite(c)} style={{ flex: 1 }} />
                ) : (
                  <Muted style={{ flex: 1, alignSelf: 'center' }}>Ask {owner} for an invite code.</Muted>
                )}
                {c.myRole !== 'owner' && (
                  <Button title="Leave" variant="ghost" onPress={() => confirmLeave(c)} style={{ flex: 1 }} />
                )}
              </View>
            </View>
          );
        })}

        {waiting.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Waiting for approval</Text>
            {waiting.map((c) => (
              <Muted key={c.id}>{c.name}</Muted>
            ))}
          </View>
        )}

        {isStudent && !ownsCircle && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Create your circle</Text>
            <Muted style={{ marginBottom: 12 }}>{"You'll get a code to send to your parents and family."}</Muted>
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
          <Input
            placeholder="8-letter code"
            autoCapitalize="characters"
            autoCorrect={false}
            value={code}
            onChangeText={setCode}
            maxLength={9}
          />
          <Button title="Ask to join" loading={busy} disabled={code.trim().length < 8} onPress={join} style={{ marginTop: 10 }} />
          {notice ? <Muted style={{ marginTop: 10 }}>{notice}</Muted> : null}
        </View>

        <Button title="Sign out" variant="ghost" onPress={signOut} style={{ marginTop: 32 }} />
        <Pressable onPress={confirmDelete} style={styles.deleteLink} hitSlop={8}>
          <Text style={styles.deleteText}>Delete my account</Text>
        </Pressable>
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
  requests: { borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, marginBottom: 12, gap: 8 },
  requestsTitle: { fontSize: 14, fontWeight: '800', color: colors.muted },
  request: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  requestName: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
  smallBtn: { height: 40, paddingHorizontal: 14 },
  deleteLink: { alignSelf: 'center', marginTop: 20, padding: 8 },
  deleteText: { color: colors.danger, fontWeight: '700' },
});
