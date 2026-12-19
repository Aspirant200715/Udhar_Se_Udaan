import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../../ui/Text';
import { useI18n } from '../../i18n';
import { CameraView, useCameraPermissions } from 'expo-camera';
import type { ApiResponse, PayeeData, PaymentAttempt, PostpaidAccount, PostpaidHistoryData, PostpaidRepaymentData } from '@udaan/shared';
import { customerApi } from '../../api/customer';
import { currentToken, newClientTxnId } from '../../api/client';
import { colors } from '../../ui/theme';
import { formatDate, formatRupees, parseRupeesToPaise } from '../merchant/format';
import { PaymentStatusCard, type PayState } from './PaymentStatusCard';
import { pendingStore, settlePending, type PendingWrite } from './pending';
import { bindSession } from './submit';
import { useBack } from '../../ui/useBack';
import { Button, Card, Notice, Row, ui } from './ui';

/** The seeded demo shop. Used when the camera is unavailable or permission is denied. */
const DEMO_SHOP_QR = process.env.EXPO_PUBLIC_DEMO_SHOP_QR ?? 'upi://pay?pa=ganeshkirana@demo';
const store = pendingStore();

type WalletView = { name: 'home' } | { name: 'scan' } | { name: 'pay'; qr: string } | { name: 'pending'; pending: PendingWrite } | { name: 'repay' };

/** Sends a saved write with its original IDs, bound to the session that is sending it. */
function sendPending(pending: PendingWrite, token: string | null): Promise<ApiResponse<PaymentAttempt | PostpaidRepaymentData>> {
  return pending.kind === 'PAY'
    ? customerApi.pay(pending.qr, pending.amountPaise, pending.clientTxnId, pending.idempotencyKey, token)
    : customerApi.repay(pending.amountPaise, pending.clientTxnId, pending.idempotencyKey, token);
}

export function WalletTab({ ownerUserId, onOpenCredit }: { ownerUserId: string; onOpenCredit: () => void }) {
  const { t } = useI18n();
  const [account, setAccount] = useState<PostpaidAccount | null | 'none'>(null);
  const [history, setHistory] = useState<PostpaidHistoryData | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingWrite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<WalletView>({ name: 'home' });

  const load = useCallback(async () => {
    setError(null);
    setHistoryError(null);
    // An unfinished payment or repayment survives leaving the screen and restarting the app.
    setPending(await store.load(ownerUserId));
    const res = await customerApi.account();
    if (!res.ok) {
      if (res.error.code === 'NOT_FOUND') setAccount('none');
      else setError(res.error.message);
      return;
    }
    setAccount(res.data);
    const h = await customerApi.history();
    if (h.ok) setHistory(h.data);
    else setHistoryError(h.error.message);
  }, [ownerUserId]);
  useEffect(() => { void load(); }, [load]);

  const back = () => { setView({ name: 'home' }); void load(); };
  useBack(view.name !== 'home', back);

  if (account === 'none') {
    return (
      <ScrollView contentContainerStyle={ui.screen}>
        <Card title={t('No Postpaid yet')}>
          <Text style={ui.body}>{t('Activate Postpaid from the Credit tab to pay shops by QR.')}</Text>
          <Button label={t('Go to Credit')} onPress={onOpenCredit} />
        </Card>
      </ScrollView>
    );
  }
  if (view.name === 'scan') return <QrScanner onScanned={(qr) => setView({ name: 'pay', qr })} onCancel={back} />;
  if (view.name === 'pay') return <PayScreen ownerUserId={ownerUserId} qr={view.qr} onPending={(p) => setView({ name: 'pending', pending: p })} onCancel={back} />;
  if (view.name === 'pending') return <PendingScreen pending={view.pending} onDone={back} />;
  if (view.name === 'repay' && account) return <RepayScreen ownerUserId={ownerUserId} account={account} onPending={(p) => setView({ name: 'pending', pending: p })} onCancel={back} />;

  return (
    <ScrollView contentContainerStyle={ui.screen}>
      {error ? <><Notice text={error} /><Button label={t('Try again')} tone="secondary" onPress={load} /></> : null}
      {!account && !error ? <ActivityIndicator color={colors.blue} /> : null}
      {pending ? (
        <Card title={pending.kind === 'PAY' ? t('Unfinished payment') : t('Unfinished repayment')}>
          <Text style={ui.body}>
            {pending.kind === 'PAY' ? t('{amount} to {shop} was not confirmed.', { amount: formatRupees(pending.amountPaise), shop: pending.shopName }) : t('{amount} Postpaid repayment was not confirmed.', { amount: formatRupees(pending.amountPaise) })}
          </Text>
          <Button label={t('Check and finish it')} onPress={() => setView({ name: 'pending', pending })} />
          <Text style={ui.caption}>{t('New payments are paused until this one is confirmed, so nothing is charged twice.')}</Text>
        </Card>
      ) : null}
      {account ? (
        <>
          <View style={{ backgroundColor: colors.navy, borderRadius: 18, padding: 18, gap: 4 }}>
            <Text style={{ color: '#C9D6E6', fontSize: 13 }}>{t('Postpaid available')}</Text>
            <Text style={{ color: colors.white, fontSize: 32, fontWeight: '700' }}>{formatRupees(account.availablePaise)}</Text>
            <Text style={{ color: '#C9D6E6', fontSize: 13 }}>{t('of {limit} limit', { limit: formatRupees(account.limitPaise) })}{account.status !== 'ACTIVE' ? ` · ${t('paused')}` : ''}</Text>
          </View>
          <Card>
            <Row label={t('You owe')} value={formatRupees(account.outstandingPaise)} />
            <Row label={t('Due date')} value={account.dueDate ? new Date(account.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : t('Nothing due')} />
          </Card>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button label={t('Scan & pay')} onPress={() => setView({ name: 'scan' })} disabled={account.status !== 'ACTIVE' || !!pending} /></View>
            <View style={{ flex: 1 }}><Button label={t('Repay')} tone="secondary" onPress={() => setView({ name: 'repay' })} disabled={account.outstandingPaise === 0 || !!pending} /></View>
          </View>
          {historyError ? <><Notice text={`${t("Couldn't load your transactions:")} ${historyError}`} /><Button label={t('Retry')} tone="secondary" onPress={load} /></> : <HistoryList history={history} />}
        </>
      ) : null}
    </ScrollView>
  );
}

function HistoryList({ history }: { history: PostpaidHistoryData | null }) {
  const { t } = useI18n();
  if (!history) return null;
  const rows = [
    ...history.payments.map((p) => ({ id: p.id, at: p.createdAt, title: p.merchantShopName, note: t(p.status === 'FAILED' ? 'Failed' : p.status === 'REVERSED' ? 'Cancelled' : 'Paid on Postpaid'), amount: p.amountPaise, credit: false, muted: p.status === 'FAILED' || p.status === 'REVERSED' })),
    ...history.repayments.map((r) => ({ id: r.id, at: r.createdAt, title: t('Repayment'), note: t('Paid back'), amount: r.amountPaise, credit: true, muted: false })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Card title={t('Recent activity')}>
      <Text style={ui.caption}>{t('Your latest 50 payments and 50 repayments.')}</Text>
      {rows.length === 0 ? <Text style={ui.caption}>{t('No transactions yet.')}</Text> : null}
      {rows.map((r) => (
        <View key={r.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, opacity: r.muted ? 0.55 : 1 }}>
          <View style={{ flex: 1 }}>
            <Text style={ui.label}>{r.title}</Text>
            <Text style={ui.caption}>{formatDate(r.at)} · {r.note}</Text>
          </View>
          <Text style={{ fontWeight: '700', color: r.credit ? colors.success : colors.navy }}>{r.credit ? '−' : ''}{formatRupees(r.amount)}</Text>
        </View>
      ))}
    </Card>
  );
}

function QrScanner({ onScanned, onCancel }: { onScanned: (qr: string) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const [manual, setManual] = useState('');
  const scanned = useRef(false);
  const granted = permission?.granted === true;
  const denied = permission ? !permission.granted && !permission.canAskAgain : false;

  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onCancel} accessibilityRole="button"><Text style={ui.link}>‹ {t('Wallet')}</Text></Pressable>
      <Card title={t("Scan the shop's QR")}>
        {granted ? (
          <View style={{ height: 280, borderRadius: 12, overflow: 'hidden' }}>
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                if (scanned.current || !data) return;
                scanned.current = true;
                onScanned(data);
              }}
            />
          </View>
        ) : denied ? (
          <Notice tone="info" text={t('Camera access is off. Use the demo shop QR below, or allow the camera in phone settings.')} />
        ) : (
          <Button label={t('Allow camera')} onPress={() => { void requestPermission(); }} />
        )}
      </Card>
      <Card title={t('No camera?')}>
        <Button label={t('Use demo shop QR (Shree Ganesh Kirana)')} tone="secondary" onPress={() => onScanned(DEMO_SHOP_QR)} />
        <TextInput value={manual} onChangeText={setManual} placeholder={t("Or paste the shop's UPI QR text")} autoCapitalize="none" style={ui.input} accessibilityLabel={t('QR text')} />
        <Button label={t('Use this QR')} tone="secondary" onPress={() => onScanned(manual.trim())} disabled={!manual.trim()} />
      </Card>
    </ScrollView>
  );
}

/** Resolves the QR to a verified shop first; the customer confirms the name and amount together. */
function PayScreen({ ownerUserId, qr, onPending, onCancel }: {
  ownerUserId: string; qr: string; onPending: (p: PendingWrite) => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const [payee, setPayee] = useState<PayeeData | null>(null);
  const [payeeError, setPayeeError] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');
  const [saving, setSaving] = useState(false);
  const amountPaise = parseRupeesToPaise(amountText);

  useEffect(() => {
    void customerApi.payee(qr).then((res) => {
      if (res.ok) setPayee(res.data);
      else setPayeeError(res.error.code === 'NOT_FOUND' ? t('This QR is not a shop on Udaan. Nothing was charged.') : res.error.message);
    });
  }, [qr, t]);

  const confirm = async () => {
    if (!amountPaise || !payee) return;
    setSaving(true);
    const pending: PendingWrite = {
      kind: 'PAY', ownerUserId, qr, shopName: payee.shopName, amountPaise,
      idempotencyKey: newClientTxnId(), clientTxnId: `cust-${newClientTxnId()}`, createdAt: new Date().toISOString(),
    };
    await store.save(pending); // before the first send
    onPending(pending);
  };

  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onCancel} accessibilityRole="button"><Text style={ui.link}>‹ {t('Wallet')}</Text></Pressable>
      {payeeError ? <Notice text={payeeError} /> : null}
      {!payee && !payeeError ? <ActivityIndicator color={colors.blue} /> : null}
      {payee ? (
        <Card title={t('Pay {shop}', { shop: payee.shopName })}>
          <Text style={ui.caption}>{t('Verified shop for this QR. Check the name before you pay.')}</Text>
          <Text style={ui.label}>{t('Amount (₹)')}</Text>
          <TextInput autoFocus value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" placeholder="0" style={[ui.input, { fontSize: 24 }]} accessibilityLabel={t('Amount in rupees')} />
          {amountText && !amountPaise ? <Notice text={t('Enter an amount like 120 or 120.50.')} /> : null}
          <Button
            label={amountPaise ? t('Pay {amount} to {shop}', { amount: formatRupees(amountPaise), shop: payee.shopName }) : t('Pay')}
            onPress={confirm}
            disabled={!amountPaise || saving}
          />
        </Card>
      ) : null}
    </ScrollView>
  );
}

function RepayScreen({ ownerUserId, account, onPending, onCancel }: {
  ownerUserId: string; account: PostpaidAccount; onPending: (p: PendingWrite) => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const [amountText, setAmountText] = useState(String(account.outstandingPaise / 100));
  const [saving, setSaving] = useState(false);
  const amountPaise = parseRupeesToPaise(amountText);
  const tooMuch = amountPaise !== null && amountPaise > account.outstandingPaise;

  const confirm = async () => {
    if (!amountPaise || tooMuch) return;
    setSaving(true);
    const pending: PendingWrite = {
      kind: 'REPAY', ownerUserId, amountPaise,
      idempotencyKey: newClientTxnId(), clientTxnId: `cust-${newClientTxnId()}`, createdAt: new Date().toISOString(),
    };
    await store.save(pending);
    onPending(pending);
  };

  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onCancel} accessibilityRole="button"><Text style={ui.link}>‹ {t('Wallet')}</Text></Pressable>
      <Card title={t('Repay Postpaid')}>
        <Row label={t('You owe')} value={formatRupees(account.outstandingPaise)} />
        <Text style={ui.label}>{t('Amount (₹)')}</Text>
        <TextInput value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" style={[ui.input, { fontSize: 24 }]} accessibilityLabel={t('Repayment amount in rupees')} />
        {tooMuch ? <Notice text={t('That is more than you owe ({amount}).', { amount: formatRupees(account.outstandingPaise) })} /> : null}
        <Text style={ui.caption}>{t('Demo: repayment is simulated; no money moves.')}</Text>
        <Button label={amountPaise ? t('Repay {amount}', { amount: formatRupees(amountPaise) }) : t('Repay')} onPress={confirm} disabled={!amountPaise || tooMuch || saving} />
      </Card>
    </ScrollView>
  );
}

/** Sends (or resends) a saved write with its fixed amount and IDs until the server gives a definite answer. */
function PendingScreen({ pending, onDone }: { pending: PendingWrite; onDone: () => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<PayState>({ phase: 'sending' });
  const [repaid, setRepaid] = useState<string | null>(null);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setState({ phase: 'sending' });
    const session = bindSession(currentToken);
    const outcome = await settlePending(store, pending, (p) => sendPending(p, session.token), {
      isCurrent: session.isCurrent,
      onRetry: (n) => setState({ phase: 'checking', attempt: n }),
    });
    running.current = false;
    if (outcome.kind === 'uncertain') return setState({ phase: 'uncertain', message: outcome.message });
    if (outcome.kind === 'rejected') {
      const message = outcome.code === 'OVERPAYMENT' ? t('That is more than you owe on Postpaid.')
        : outcome.code === 'NOT_FOUND' ? t('This QR is not a shop on Udaan, or you have no Postpaid account.') : outcome.message;
      return setState({ phase: 'rejected', message });
    }
    if (pending.kind === 'PAY') return setState({ phase: 'done', payment: outcome.data as PaymentAttempt });
    const { account } = outcome.data as PostpaidRepaymentData;
    setRepaid(t('Paid back {amount}. You now owe {owed}.', { amount: formatRupees(pending.amountPaise), owed: formatRupees(account.outstandingPaise) }));
  }, [pending, t]);
  useEffect(() => { void run(); }, [run]);

  if (repaid) {
    return (
      <ScrollView contentContainerStyle={ui.screen}>
        <Card title={t('Repayment done')}>
          <Notice tone="success" text={repaid} />
          <Button label={t('Done')} onPress={onDone} />
        </Card>
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={ui.screen}>
      <Card>
        <Row label={pending.kind === 'PAY' ? t('Paying') : t('Repaying')} value={pending.kind === 'PAY' ? pending.shopName : 'Postpaid'} />
        <Row label={t('Amount')} value={formatRupees(pending.amountPaise)} />
      </Card>
      <PaymentStatusCard state={state} onCheckAgain={run} onDone={onDone} />
      {state.phase === 'uncertain' ? <Button label={t('Back to wallet (keeps it saved)')} tone="secondary" onPress={onDone} /> : null}
    </ScrollView>
  );
}
