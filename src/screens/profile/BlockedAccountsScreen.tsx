import React from 'react';
import {
  View, StyleSheet, SafeAreaView, FlatList, TouchableOpacity, Alert, ActivityIndicator,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ProfileStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { getBlockedUsers, unblockUser } from '@/lib/safety';
import { qk } from '@/lib/queryKeys';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  navigation: NativeStackNavigationProp<ProfileStackParamList, 'BlockedAccounts'>;
};

// The other half of blocking. Without a way back, a mis-tap on "Block" would be
// permanent — and the people on this list are invisible to every other surface in the
// app (that's what the block does), so this screen is the only place they can appear.
//
// The names come from the `blocked_profiles` RPC rather than a normal read: the
// profiles policy deliberately hides exactly these rows from you, so a plain select
// would return nothing to show.
export function BlockedAccountsScreen({ navigation }: Props) {
  const queryClient = useQueryClient();

  const { data: blocked = [], isLoading } = useQuery({
    queryKey: qk.blockedUsers,
    queryFn: getBlockedUsers,
  });

  function confirmUnblock(userId: string, name: string) {
    Alert.alert(
      `Unblock ${name}?`,
      'You’ll be able to see each other again. Following isn’t restored — if you '
      + 'followed each other before, you’ll need to follow again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unblock',
          onPress: async () => {
            try {
              await unblockUser(userId);
              queryClient.invalidateQueries({ queryKey: qk.blockedUsers });
              queryClient.invalidateQueries({ queryKey: qk.blockedIds });
              queryClient.invalidateQueries({ queryKey: qk.feed });
            } catch {
              Alert.alert('Could not unblock', 'Check your connection and try again.');
            }
          },
        },
      ],
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={8}>
          <AppText variant="body" weight="medium" color={COLORS.accent}>‹ Back</AppText>
        </TouchableOpacity>
        <AppText variant="headline">Blocked accounts</AppText>
        <View style={styles.topBarSpacer} />
      </View>

      {isLoading ? (
        <View style={styles.centered}><ActivityIndicator color={COLORS.text} /></View>
      ) : (
        <FlatList
          data={blocked}
          keyExtractor={(u) => u.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.empty}>
              <AppText variant="body" color={COLORS.textSecondary} style={styles.emptyText}>
                You haven’t blocked anyone.
              </AppText>
              <AppText variant="caption" style={styles.emptyText}>
                Blocking someone hides you from each other everywhere in Zoi.
              </AppText>
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Avatar uri={item.avatar_url} size={44} />
              <View style={styles.rowText}>
                <AppText variant="body" weight="medium" numberOfLines={1}>{item.name}</AppText>
                <AppText variant="caption" numberOfLines={1}>@{item.handle}</AppText>
              </View>
              <TouchableOpacity
                style={styles.unblock}
                onPress={() => confirmUnblock(item.id, item.name)}
                activeOpacity={0.8}
              >
                <AppText variant="subhead" weight="semibold" color={COLORS.text}>Unblock</AppText>
              </TouchableOpacity>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: SPACING.xl, paddingVertical: SPACING.md,
  },
  topBarSpacer: { width: 48 },
  list: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.xxl },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border,
  },
  rowText: { flex: 1 },
  unblock: {
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full, borderWidth: 1, borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  empty: { paddingTop: SPACING.xxl, gap: SPACING.sm },
  emptyText: { textAlign: 'center' },
});
