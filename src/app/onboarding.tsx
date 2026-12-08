import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Heading, Input, Muted } from '@/components/ui';
import { saveProfile } from '@/lib/api';
import { useSession } from '@/lib/session';
import { colors, radius } from '@/lib/theme';
import type { Role } from '@/lib/types';

const ROLES: { value: Role; label: string; hint: string }[] = [
  { value: 'student', label: "I'm the student", hint: 'Start a circle and invite your family' },
  { value: 'parent', label: "I'm a parent", hint: 'Join one circle per kid with their invite code' },
  { value: 'family', label: 'Other family', hint: 'Siblings, grandparents, anyone close' },
];

export default function Onboarding() {
  const { refreshProfile } = useSession();
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('student');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await saveProfile(name.trim(), role);
      await refreshProfile();
    } catch (e) {
      Alert.alert('Could not save', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.wrap}>
        <Heading>Welcome in</Heading>
        <Muted style={{ marginTop: 6, marginBottom: 24 }}>What should your family call you?</Muted>
        <Input placeholder="Mom, Dad, Jordan…" value={name} onChangeText={setName} maxLength={40} />

        <View style={{ gap: 10, marginVertical: 24 }}>
          {ROLES.map((r) => (
            <Pressable key={r.value} onPress={() => setRole(r.value)} style={[styles.role, role === r.value && styles.roleOn]}>
              <Text style={styles.roleLabel}>{r.label}</Text>
              <Text style={styles.roleHint}>{r.hint}</Text>
            </Pressable>
          ))}
        </View>

        <Button title="Continue" onPress={save} loading={busy} disabled={!name.trim()} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  wrap: { flex: 1, padding: 24, justifyContent: 'center' },
  role: { borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, padding: 16, backgroundColor: colors.card },
  roleOn: { borderColor: colors.accent, backgroundColor: '#FFF1E6' },
  roleLabel: { fontSize: 16, fontWeight: '700', color: colors.ink },
  roleHint: { fontSize: 13, color: colors.muted, marginTop: 2 },
});
