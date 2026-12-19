import { ActivityIndicator, View } from 'react-native';
import { Text } from '../../ui/Text';
import { useI18n } from '../../i18n';
import type { PaymentAttempt } from '@udaan/shared';
import { colors } from '../../ui/theme';
import { formatRupees } from '../merchant/format';
import { Button, Card, Notice, ui } from './ui';

export type PayState =
  | { phase: 'sending' }
  | { phase: 'checking'; attempt: number }
  | { phase: 'uncertain'; message: string }
  | { phase: 'done'; payment: PaymentAttempt }
  | { phase: 'rejected'; message: string };

const FAILURE_TEXT: Record<string, string> = {
  INSUFFICIENT_CREDIT: 'Not enough Postpaid balance for this amount.',
  ACCOUNT_NOT_ACTIVE: 'Your Postpaid account is paused, so this payment did not go through.',
};

/** One card for every outcome. An uncertain payment never offers "pay again", only "check again". */
export function PaymentStatusCard({ state, onCheckAgain, onDone }: { state: PayState; onCheckAgain: () => void; onDone: () => void }) {
  const { t } = useI18n();
  if (state.phase === 'sending' || state.phase === 'checking') {
    return (
      <Card title={t('Paying…')}>
        <ActivityIndicator color={colors.blue} />
        <Text style={ui.body}>{state.phase === 'sending' ? t('Sending your payment.') : t('Confirming with the server (check {n}).', { n: state.attempt + 1 })}</Text>
        <Text style={ui.caption}>{t("Please don't close the app. You won't be charged twice.")}</Text>
      </Card>
    );
  }
  if (state.phase === 'uncertain') {
    return (
      <Card title={t('Payment not confirmed yet')}>
        <Notice tone="info" text={t("We couldn't confirm this payment. It may have gone through. Don't start a new payment.")} />
        <Text style={ui.caption}>
          {t('Finishing sends this same payment request again. If it already went through, you are not charged again; if it never reached us, it completes now. It is saved on this phone until it is confirmed.')}
        </Text>
        <Button testID="check-again" label={t('Check and finish this payment')} onPress={onCheckAgain} />
      </Card>
    );
  }
  if (state.phase === 'rejected') {
    return (
      <Card title={t('Payment not made')}>
        <Notice text={state.message} />
        <Button label={t('Back to wallet')} tone="secondary" onPress={onDone} />
      </Card>
    );
  }
  const { payment } = state;
  const paid = payment.status === 'AUTHORIZED' || payment.status === 'SETTLED';
  return (
    <Card title={paid ? t('Paid') : t('Payment failed')}>
      <View style={{ gap: 4 }}>
        <Text style={ui.big}>{formatRupees(payment.amountPaise)}</Text>
        <Text style={ui.body}>{paid ? t('to {shop} on Postpaid', { shop: payment.merchantShopName }) : t('to {shop}', { shop: payment.merchantShopName })}</Text>
      </View>
      {paid
        ? <Notice tone="success" text={t("Payment authorized on Postpaid. It shows in the shop's payments.")} />
        : <Notice text={t(FAILURE_TEXT[payment.failureReason ?? ''] ?? 'This payment did not go through.')} />}
      <Text style={ui.caption}>{t('Ref')} {payment.id.slice(0, 8)}</Text>
      <Button label={t('Done')} onPress={onDone} />
    </Card>
  );
}
