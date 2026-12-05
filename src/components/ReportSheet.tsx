import React, { useState } from 'react';
import {
  Alert, Modal, ScrollView, StyleSheet, TextInput, TouchableOpacity, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from '@/components/ui/AppText';
import { SheetBackdrop } from '@/components/ui/SheetBackdrop';
import { REPORT_REASONS, ReportReason, reportContent } from '@/lib/safety';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

export type ReportTarget =
  | { type: 'user'; userId: string }
  | { type: 'experience'; experienceId: string }
  | { type: 'trip'; tripId: string };

type Props = {
  visible: boolean;
  target: ReportTarget;
  // What's being reported, for the confirmation copy ("Reported Alex").
  subject: string;
  onClose: () => void;
};

// Pick a reason, optionally add context, send. Required by App Store Guideline 1.2,
// which wants a way to report objectionable content — not just to block it.
//
// A reason is mandatory because "someone reported this" with no category is not
// triageable, and the free-text box is optional because requiring an explanation is
// friction on exactly the people least likely to push through it.
export function ReportSheet({ visible, target, subject, onClose }: Props) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [detail, setDetail] = useState('');
  const [sending, setSending] = useState(false);

  function reset() {
    setReason(null);
    setDetail('');
    setSending(false);
  }

  async function submit() {
    if (!reason || sending) return;
    setSending(true);
    try {
      await reportContent(target, reason, detail);
      reset();
      onClose();
      // Say what happens next. "Thanks, we'll look at it" with no detail reads as a
      // black hole, and for a solo app it's also the honest description.
      Alert.alert(
        'Report sent',
        `Thanks — we review every report, usually within a day. ${subject} won't know `
        + 'you reported them. If you want them out of your app entirely, you can also '
        + 'block them.',
      );
    } catch {
      setSending(false);
      Alert.alert('Could not send report', 'Check your connection and try again.');
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <SheetBackdrop onPressScrim={() => { reset(); onClose(); }}>
        <View style={styles.sheet}>
          <View style={styles.headerRow}>
            <AppText variant="headline">Report</AppText>
            <TouchableOpacity onPress={() => { reset(); onClose(); }} hitSlop={8} accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={COLORS.textSecondary} />
            </TouchableOpacity>
          </View>
          <AppText variant="caption" style={styles.subtitle}>
            What&rsquo;s wrong with {subject}?
          </AppText>

          <ScrollView style={styles.reasons} keyboardShouldPersistTaps="handled">
            {REPORT_REASONS.map((r) => {
              const selected = reason === r.key;
              return (
                <TouchableOpacity
                  key={r.key}
                  style={styles.reason}
                  onPress={() => setReason(r.key)}
                  activeOpacity={0.7}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                >
                  <AppText
                    variant="body"
                    weight={selected ? 'semibold' : 'regular'}
                    color={selected ? COLORS.brand : COLORS.text}
                  >
                    {r.label}
                  </AppText>
                  {selected && <Ionicons name="checkmark" size={18} color={COLORS.brand} />}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <TextInput
            style={styles.detail}
            value={detail}
            onChangeText={setDetail}
            placeholder="Anything else we should know? (optional)"
            placeholderTextColor={COLORS.textMuted}
            multiline
            maxLength={1000}
          />

          <TouchableOpacity
            style={[styles.submit, (!reason || sending) && styles.submitDisabled]}
            onPress={submit}
            disabled={!reason || sending}
            activeOpacity={0.8}
          >
            <AppText variant="body" weight="semibold" color={COLORS.background}>
              {sending ? 'Sending…' : 'Send report'}
            </AppText>
          </TouchableOpacity>
        </View>
      </SheetBackdrop>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: COLORS.background,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.xl,
    maxHeight: '85%',
  },
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  subtitle: { marginTop: SPACING.xs, marginBottom: SPACING.md },
  reasons: { flexGrow: 0 },
  reason: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  detail: {
    marginTop: SPACING.md,
    minHeight: 72,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    backgroundColor: COLORS.surface,
    color: COLORS.text,
    textAlignVertical: 'top',
  },
  submit: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
  submitDisabled: { opacity: 0.4 },
});
