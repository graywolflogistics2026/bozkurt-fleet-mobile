import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { MutedText } from '@/src/components/ui';
import { useTaxYearData } from '@/src/data/taxYearData';
import { useFormatters } from '@/src/i18n/format';
import { localDay } from '@/src/import/printedDates';
import { hasPrimeHeldFunds, primeHeldFunds, type HeldFundsSettlement } from '@/src/stats/primeHeldFunds';
import { homePerDiemOf } from '@/src/stats/homePerDiem';
import { colors, radii, spacing, typography } from '@/src/theme';

// HELD BY CARRIER ON HOME (owner decision 2026-12-06, DISPLAY ONLY). Under
// the miles tiles, for a Prime account with stored funds (statement.funds,
// src/stats/primeHeldFunds.ts); hidden otherwise.
export function HomeHeldFundsGroup({
  settlements,
  truckScope,
  window,
}: {
  settlements: HeldFundsSettlement[];
  truckScope: string | null;
  window: { startIso?: string | null; endIso?: string | null } | null;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { money, date } = useFormatters();
  const show = useMemo(() => hasPrimeHeldFunds(settlements, truckScope), [settlements, truckScope]);
  const funds = useMemo(() => primeHeldFunds(settlements, truckScope, window), [settlements, truckScope, window]);
  if (!show) return null;

  const dash = t('common.dash');
  const amount = (n: number | null) => (n == null ? dash : money(n));
  const added = (n: number | null) => (n == null ? undefined : t('homeHeld.added', { amount: money(n) }));
  const toSettlements = () => router.push('/(tabs)/more/settlements' as Href);

  return (
    <View style={{ marginBottom: spacing.sm }}>
      <MutedText style={{ fontWeight: '700', marginBottom: spacing.xs }}>{t('homeHeld.title')}</MutedText>
      <View style={styles.row}>
        <Tile label={t('homeHeld.bond')} value={amount(funds.bond.balance)} subtext={added(funds.bond.added)} onPress={toSettlements} />
        <Tile label={t('homeHeld.tire')} value={amount(funds.tire.balance)} subtext={added(funds.tire.added)} onPress={toSettlements} />
        <Tile label={t('homeHeld.priorTire')} value={amount(funds.priorTire.balance)} subtext={t('homeHeld.priorTireNote')} onPress={toSettlements} />
      </View>
      <MutedText style={{ marginTop: -spacing.xs, marginBottom: spacing.sm }} numberOfLines={2}>
        {funds.bond.asOf ? t('homeHeld.asOf', { date: date(localDay(funds.bond.asOf)) }) : t('homeHeld.noWeek')}
        {funds.weeks > 0 && funds.tire.balance == null ? ` ${t('homeHeld.tireNotTied')}` : ''}
      </MutedText>
    </View>
  );
}

// PER DIEM ON HOME (owner decision 2026-12-06): every account with per diem
// days in the period (src/stats/homePerDiem.ts); hidden when 0 or unknown.
export function HomePerDiemTile({ perDiemDays }: { perDiemDays: number | null }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { money } = useFormatters();
  const taxYear = useTaxYearData();
  const perDiem = homePerDiemOf(perDiemDays, taxYear.data?.data?.per_diem ?? null);
  if (!perDiem) return null;
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <View style={styles.row}>
        <Tile
          label={t('homeHeld.perDiem')}
          value={perDiem.amount == null ? t('common.dash') : `~${money(perDiem.amount)}`}
          subtext={t('homeHeld.perDiemDays', { count: perDiem.days })}
          onPress={() => router.push('/(tabs)/more/tax-estimator' as Href)}
        />
      </View>
      <MutedText style={{ marginTop: -spacing.xs }} numberOfLines={2}>
        {t('homeHeld.perDiemNote')} {t('common.legalFootnote')}
      </MutedText>
    </View>
  );
}

function Tile({ label, value, subtext, onPress }: { label: string; value: string; subtext?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.tile, pressed && { opacity: 0.85 }]}>
      <Text style={{ color: colors.muted, fontSize: typography.size.xs }} numberOfLines={1}>
        {label}
      </Text>
      <Text style={{ color: colors.text, fontWeight: '700', fontSize: typography.size.md }} numberOfLines={1}>
        {value}
      </Text>
      {!!subtext && (
        <Text style={{ color: colors.muted, fontSize: 10, marginTop: 2, fontWeight: '700' }} numberOfLines={1}>
          {subtext}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  tile: { flex: 1, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, padding: spacing.sm },
});
