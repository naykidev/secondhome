import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { setReaction } from '@/lib/api';
import { colors, radius } from '@/lib/theme';
import { REACTIONS, type Emoji, type Post, type Reaction } from '@/lib/types';

export function PostCard({ post, myId }: { post: Post; myId: string }) {
  const [swap, setSwap] = useState(false);
  const [reactions, setReactions] = useState<Reaction[]>(post.reactions);
  const mine = reactions.find((r) => r.user_id === myId)?.emoji ?? null;
  const isMe = post.user_id === myId;

  async function toggle(emoji: Emoji) {
    const next = mine === emoji ? null : emoji;
    const previous = reactions;
    const others = reactions.filter((r) => r.user_id !== myId);
    setReactions(next ? [...others, { post_id: post.id, user_id: myId, emoji: next }] : others);
    try {
      await setReaction(post.id, next);
    } catch {
      setReactions(previous);
    }
  }

  const big = swap ? post.frontUrl : post.backUrl;
  const small = swap ? post.backUrl : post.frontUrl;
  const time = new Date(post.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{post.author.display_name.slice(0, 1).toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{isMe ? 'You' : post.author.display_name}</Text>
          <Text style={styles.meta}>
            {time}
            {post.is_late ? ' · late' : ''}
          </Text>
        </View>
      </View>

      <View style={styles.photo}>
        <Image source={imageSource(big)} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
        <Pressable onPress={() => setSwap((s) => !s)} style={styles.inset}>
          <Image source={imageSource(small)} style={StyleSheet.absoluteFill} contentFit="cover" />
        </Pressable>
      </View>

      {post.caption ? <Text style={styles.caption}>{post.caption}</Text> : null}

      <View style={styles.reactions}>
        {REACTIONS.map((emoji) => {
          const count = reactions.filter((r) => r.emoji === emoji).length;
          const on = mine === emoji;
          return (
            <Pressable key={emoji} onPress={() => toggle(emoji)} style={[styles.chip, on && styles.chipOn]}>
              <Text style={styles.emoji}>{emoji}</Text>
              {count > 0 && <Text style={[styles.count, on && { color: colors.accent }]}>{count}</Text>}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Accepts a remote URL, a local file URI, or a bundled image (demo mode). */
export function imageSource(src?: string | number) {
  return typeof src === 'number' ? src : { uri: src };
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 12, marginBottom: 16, borderWidth: 1, borderColor: colors.line },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10, paddingHorizontal: 4 },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.night, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.glow, fontWeight: '800', fontSize: 16 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 13, color: colors.muted },
  photo: { aspectRatio: 3 / 4, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#ddd' },
  inset: {
    position: 'absolute',
    top: 10,
    left: 10,
    width: '30%',
    aspectRatio: 3 / 4,
    borderRadius: radius.sm,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.card,
  },
  caption: { fontSize: 15, color: colors.ink, marginTop: 10, paddingHorizontal: 4 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.bg },
  chipOn: { backgroundColor: '#FFE8D6' },
  emoji: { fontSize: 18 },
  count: { fontSize: 13, fontWeight: '700', color: colors.muted },
});
