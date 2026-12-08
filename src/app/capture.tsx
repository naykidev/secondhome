import { CameraView, useCameraPermissions, type CameraType } from 'expo-camera';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { imageSource } from '@/components/PostCard';
import { Button, Muted } from '@/components/ui';
import { DEMO_PHOTOS, postMoment } from '@/lib/api';
import { isDemo } from '@/lib/supabase';
import { colors, radius } from '@/lib/theme';

type Stage = 'back' | 'front' | 'review';

// Takes the outward (back) photo first, flips, then grabs the selfie (front) photo.
export default function Capture() {
  const { date, firesAt } = useLocalSearchParams<{ date: string; firesAt: string }>();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [facing, setFacing] = useState<CameraType>('back');
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<Stage>('back');
  const [backUri, setBackUri] = useState<string | number | null>(null);
  const [frontUri, setFrontUri] = useState<string | number | null>(null);
  const [caption, setCaption] = useState('');
  const [posting, setPosting] = useState(false);
  const [swap, setSwap] = useState(false);
  const secondsLeft = useCountdown(firesAt);

  // Once we flip to the front camera and it's ready, take the selfie automatically.
  useEffect(() => {
    if (stage !== 'front' || !ready) return;
    const t = setTimeout(async () => {
      const pic = await camera.current?.takePictureAsync({ quality: 0.8, shutterSound: false });
      if (pic) {
        setFrontUri(pic.uri);
        setStage('review');
      }
    }, 600);
    return () => clearTimeout(t);
  }, [stage, ready]);

  function useSamplePhotos() {
    setBackUri(DEMO_PHOTOS.back);
    setFrontUri(DEMO_PHOTOS.front);
    setStage('review');
  }

  const demoButton = isDemo ? (
    <Button title="Use sample photos (demo)" variant="ghost" onPress={useSamplePhotos} style={styles.demoBtn} />
  ) : null;

  if (!permission) return <View style={styles.black} />;
  if (!permission.granted && stage !== 'review') {
    return (
      <SafeAreaView style={[styles.black, styles.center]}>
        <Text style={styles.whiteTitle}>Camera access needed</Text>
        <Muted style={{ textAlign: 'center', marginVertical: 12, color: '#bbb' }}>
          Your daily moment uses both cameras at once.
        </Muted>
        <Button title="Allow camera" onPress={requestPermission} />
        <Button title="Not now" variant="ghost" onPress={() => router.back()} style={{ marginTop: 10 }} />
        {demoButton}
      </SafeAreaView>
    );
  }

  async function shoot() {
    if (!ready) return;
    const pic = await camera.current?.takePictureAsync({ quality: 0.8, shutterSound: false });
    if (!pic) return;
    setBackUri(pic.uri);
    setReady(false);
    setFacing('front');
    setStage('front');
  }

  function retake() {
    setBackUri(null);
    setFrontUri(null);
    setReady(false);
    setFacing('back');
    setStage('back');
  }

  async function post() {
    if (!backUri || !frontUri || !date) return;
    setPosting(true);
    try {
      await postMoment({ momentDate: date, backUri, frontUri, caption });
      router.back();
    } catch (e) {
      Alert.alert('Could not post', (e as Error).message);
    } finally {
      setPosting(false);
    }
  }

  if (stage === 'review' && backUri && frontUri) {
    const big = swap ? frontUri : backUri;
    const small = swap ? backUri : frontUri;
    return (
      <SafeAreaView style={styles.black}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.frame}>
            <Image source={imageSource(big)} style={StyleSheet.absoluteFill} contentFit="cover" />
            <Pressable onPress={() => setSwap((s) => !s)} style={styles.inset}>
              <Image source={imageSource(small)} style={StyleSheet.absoluteFill} contentFit="cover" />
            </Pressable>
          </View>
          <TextInput
            placeholder="Add a caption (optional)"
            placeholderTextColor="#888"
            value={caption}
            onChangeText={setCaption}
            maxLength={120}
            style={styles.caption}
          />
          <View style={styles.row}>
            <Button title="Retake" variant="ghost" onPress={retake} style={{ flex: 1 }} />
            <Button title="Share with family" onPress={post} loading={posting} style={{ flex: 2 }} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.black}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
        {secondsLeft !== null && (
          <Text style={[styles.timer, secondsLeft === 0 && { color: '#aaa' }]}>
            {secondsLeft > 0 ? formatSeconds(secondsLeft) : 'Late, still counts'}
          </Text>
        )}
        <View style={{ width: 20 }} />
      </View>

      <View style={styles.frame}>
        <CameraView
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing={facing}
          mirror={facing === 'front'}
          onCameraReady={() => setReady(true)}
        />
        {backUri && (
          <View style={styles.inset}>
            <Image source={imageSource(backUri)} style={StyleSheet.absoluteFill} contentFit="cover" />
          </View>
        )}
        {stage === 'front' && (
          <View style={styles.flipNote}>
            <ActivityIndicator color="#fff" />
            <Text style={styles.flipText}>Now smile 🙂</Text>
          </View>
        )}
      </View>

      <View style={styles.shutterRow}>
        <Pressable onPress={shoot} disabled={!ready || stage !== 'back'} style={styles.shutter}>
          <View style={styles.shutterInner} />
        </Pressable>
        {demoButton}
      </View>
    </SafeAreaView>
  );
}

function useCountdown(firesAt?: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!firesAt) return null;
  const deadline = new Date(firesAt).getTime() + 2 * 60 * 1000;
  return Math.max(0, Math.round((deadline - now) / 1000));
}

function formatSeconds(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  black: { flex: 1, backgroundColor: '#000' },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  whiteTitle: { color: '#fff', fontSize: 22, fontWeight: '700' },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12 },
  close: { color: '#fff', fontSize: 20 },
  timer: { color: colors.glow, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  frame: { flex: 1, marginHorizontal: 12, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#111' },
  inset: {
    position: 'absolute',
    top: 14,
    left: 14,
    width: 110,
    height: 146,
    borderRadius: radius.sm,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#000',
  },
  flipNote: { position: 'absolute', bottom: 24, alignSelf: 'center', flexDirection: 'row', gap: 8, alignItems: 'center' },
  flipText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  shutterRow: { alignItems: 'center', paddingVertical: 24 },
  shutter: { width: 82, height: 82, borderRadius: 41, borderWidth: 5, borderColor: colors.glow, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#fff' },
  caption: { color: '#fff', fontSize: 16, paddingHorizontal: 20, paddingVertical: 14 },
  row: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  demoBtn: { marginTop: 14, borderColor: '#444' },
});
