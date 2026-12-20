import React, { useState } from 'react';
import {
  ActivityIndicator, Alert, Image, ScrollView, StyleSheet, TouchableOpacity, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { rotatePhoto } from '@/lib/photoEdit';
import { describeError } from '@/lib/errors';
import { PhotoViewer } from '@/components/PhotoViewer';
import { AppText } from '@/components/ui/AppText';
import { COLORS, RADIUS, SPACING } from '@/constants/theme';

const THUMB = 88;

type Props = {
  uris: string[];
  // False once the form's photo limit is reached — the "+" tile disappears.
  canAdd: boolean;
  onAdd: () => void;
  onRemove: (uri: string) => void;
  // A rotate writes a new local file, so the tray hands back the replacement and
  // the form swaps it into its list in place.
  onReplace: (uri: string, next: string) => void;
};

/**
 * The photos you've attached while composing a post: tap one to preview it
 * full-screen, ✕ to drop it, ↻ to turn it a quarter turn.
 *
 * Each action is its own target. The whole thumbnail used to be a single
 * TouchableOpacity wired to remove, with the ✕ painted on as decoration — so
 * tapping a photo to look at it deleted it, with no confirmation and no undo.
 * Preview is the obvious meaning of tapping a photo and now gets the large
 * target; the two destructive-or-modifying actions are the small badges.
 */
export function PhotoTray({ uris, canAdd, onAdd, onRemove, onReplace }: Props) {
  // Which photo the full-screen viewer opens on; null while it's closed.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // The photo currently being rotated. Re-encoding a large photo is not instant,
  // and without this the tap looks ignored — or lands twice.
  const [rotating, setRotating] = useState<string | null>(null);

  async function rotate(uri: string) {
    if (rotating) return;
    setRotating(uri);
    try {
      onReplace(uri, await rotatePhoto(uri));
    } catch (e: unknown) {
      // describeError is code-first and meant for a console line, not a person —
      // the user gets a sentence, the detail goes where it's useful.
      console.warn(`[PhotoTray] rotate failed: ${describeError(e)}`);
      Alert.alert('Could not rotate that photo', 'Try again, or remove it and pick it back.');
    } finally {
      setRotating(null);
    }
  }

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {uris.map((uri, i) => (
          <View key={uri} style={styles.slot}>
            <TouchableOpacity
              onPress={() => setViewerIndex(i)}
              activeOpacity={0.8}
              accessibilityRole="imagebutton"
              accessibilityLabel={`Preview photo ${i + 1} of ${uris.length}`}
            >
              <Image source={{ uri }} style={styles.photo} />
            </TouchableOpacity>

            {rotating === uri && (
              // Covers the thumbnail rather than sitting beside it, so the
              // photo visibly can't be tapped while it's being rewritten.
              <View style={[styles.photo, styles.busy]}>
                <ActivityIndicator size="small" color={COLORS.surface} />
              </View>
            )}

            <TouchableOpacity
              style={[styles.badge, styles.remove]}
              onPress={() => onRemove(uri)}
              hitSlop={8}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Remove photo ${i + 1}`}
            >
              <Ionicons name="close" size={14} color={COLORS.background} />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.badge, styles.rotate]}
              onPress={() => rotate(uri)}
              disabled={!!rotating}
              hitSlop={8}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Rotate photo ${i + 1}`}
            >
              <Ionicons name="refresh" size={14} color={COLORS.background} />
            </TouchableOpacity>
          </View>
        ))}

        {canAdd && (
          <TouchableOpacity
            style={styles.add}
            onPress={onAdd}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Add photos"
          >
            <AppText variant="display" weight="regular" color={COLORS.textMuted}>+</AppText>
          </TouchableOpacity>
        )}
      </ScrollView>

      <PhotoViewer
        visible={viewerIndex !== null}
        uris={uris}
        initialIndex={viewerIndex ?? 0}
        onClose={() => setViewerIndex(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // The badges overhang the slot by 6 on three sides, so the row carries padding
  // wider than that for them to sit in — otherwise the first and last thumbnail
  // have theirs clipped by the ScrollView's edge. The gap is a step wider than
  // the old strip's for the same reason: one thumbnail's rotate badge would
  // otherwise crowd the next one.
  row: { gap: SPACING.md, paddingVertical: SPACING.sm, paddingHorizontal: SPACING.sm },
  slot: { width: THUMB, height: THUMB },
  photo: {
    width: THUMB, height: THUMB,
    borderRadius: RADIUS.md, backgroundColor: COLORS.border,
  },
  busy: {
    position: 'absolute', top: 0, left: 0,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: COLORS.overlay,
  },
  badge: {
    position: 'absolute',
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: COLORS.text,
  },
  remove: { top: -6, right: -6 },
  rotate: { bottom: -6, right: -6 },
  add: {
    width: THUMB, height: THUMB, borderRadius: RADIUS.md,
    borderWidth: 1.5, borderColor: COLORS.border, borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.surface,
  },
});
