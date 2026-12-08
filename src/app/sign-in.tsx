import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Heading, Input, Muted } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { APP_NAME, colors } from '@/lib/theme';

// Email one-time code sign-in: no passwords for parents to forget.
export default function SignIn() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function sendCode() {
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase() });
    setBusy(false);
    if (error) Alert.alert('Could not send code', error.message);
    else setSent(true);
  }

  async function verify() {
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) Alert.alert('That code did not work', error.message);
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.wrap}>
        <View style={styles.hero}>
          <Text style={styles.logo}>💡</Text>
          <Heading>{APP_NAME}</Heading>
          <Muted style={{ textAlign: 'center', marginTop: 8 }}>
            One photo a day, at the same moment, between college and home.
          </Muted>
        </View>

        {!sent ? (
          <View style={styles.form}>
            <Input
              placeholder="you@school.edu"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <Button title="Send me a code" onPress={sendCode} loading={busy} disabled={!email.includes('@')} />
          </View>
        ) : (
          <View style={styles.form}>
            <Muted>We sent a 6-digit code to {email}.</Muted>
            <Input placeholder="123456" keyboardType="number-pad" value={code} onChangeText={setCode} maxLength={6} />
            <Button title="Sign in" onPress={verify} loading={busy} disabled={code.length < 6} />
            <Button title="Use a different email" variant="ghost" onPress={() => setSent(false)} />
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  wrap: { flex: 1, padding: 24, justifyContent: 'center' },
  hero: { alignItems: 'center', marginBottom: 40 },
  logo: { fontSize: 56, marginBottom: 12 },
  form: { gap: 12 },
});
