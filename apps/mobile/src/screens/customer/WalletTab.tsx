import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import type { PostpaidAccount, PostpaidHistoryData } from '@udaan/shared';
import { customerApi } from '../../api/customer';
import { newClientTxnId } from '../../api/client';
import { colors } from '../../ui/theme';
import { formatDate, formatRupees, parseRupeesToPaise } from '../merchant/format';
import { PaymentStatusCard, type PayState } from './PaymentStatusCard';
import { submitWithRetry, type Attempt } from './submit';
import { Button, Card, Notice, Row, ui } from './ui';

/** The seeded demo shop. Used when the camera is unavailable or permission is denied. */
const DEMO_SHOP_QR = process.env.EXPO_PUBLIC_DEMO_SHOP_QR ?? 'upi://pay?pa=ganeshkirana@demo';
const newAttempt = (): Attempt => ({ idempotencyKey: newClientTxnId(), clientTxnId: `cust-${newClientTxnId()}` });

type WalletView = { name: 'home' } | { name: 'scan' } | { name: 'pay'; qr: string } | { name: 'repay' };

export function WalletTab({ onOpenCredit }: { onOpenCredit: () => void }) {
  const [account, setAccount] = useState<PostpaidAccount | null | 'none'>(null);
  const [history, setHistory] = useState<PostpaidHistoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<WalletView>({ name: 'home' });

  const load = useCallback(async () => {
    setError(null);
    const res = await customerApi.account();
    if (!res.ok) {
      if (res.error.code === 'NOT_FOUND') setAccount('none');
      else setError(res.error.message);
      return;
    }
    setAccount(res.data);
    const h = await customerApi.history();
    if (h.ok) setHistory(h.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const back = () => { setView({ name: 'home' }); void load(); };

  if (account === 'none') {
    return (
      <ScrollView contentContainerStyle={ui.screen}>
        <Card title="No Postpaid yet">
          <Text style={ui.body}>Activate Postpaid from the Credit tab to pay shops by QR.</Text>
          <Button label="Go to Credit" onPress={onOpenCredit} />
        </Card>
      </ScrollView>
    );
  }
  if (view.name === 'scan') return <QrScanner onScanned={(qr) => setView({ name: 'pay', qr })} onCancel={back} />;
  if (view.name === 'pay') return <PayScreen qr={view.qr} onDone={back} />;
  if (view.name === 'repay' && account) return <RepayScreen account={account} onDone={back} />;

  return (
    <ScrollView contentContainerStyle={ui.screen}>
      {error ? <Notice text={error} /> : null}
      {!account && !error ? <ActivityIndicator color={colors.blue} /> : null}
      {account ? (
        <>
          <View style={{ backgroundColor: colors.navy, borderRadius: 18, padding: 18, gap: 4 }}>
            <Text style={{ color: '#C9D6E6', fontSize: 13 }}>Postpaid available</Text>
            <Text style={{ color: colors.white, fontSize: 32, fontWeight: '800' }}>{formatRupees(account.availablePaise)}</Text>
            <Text style={{ color: '#C9D6E6', fontSize: 13 }}>of {formatRupees(account.limitPaise)} limit{account.status !== 'ACTIVE' ? ' · paused' : ''}</Text>
          </View>
          <Card>
            <Row label="You owe" value={formatRupees(account.outstandingPaise)} />
            <Row label="Due date" value={account.dueDate ? new Date(account.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Nothing due'} />
          </Card>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button label="Scan & pay" onPress={() => setView({ name: 'scan' })} disabled={account.status !== 'ACTIVE'} /></View>
            <View style={{ flex: 1 }}><Button label="Repay" tone="secondary" onPress={() => setView({ name: 'repay' })} disabled={account.outstandingPaise === 0} /></View>
          </View>
          <HistoryList history={history} />
        </>
      ) : null}
    </ScrollView>
  );
}

function HistoryList({ history }: { history: PostpaidHistoryData | null }) {
  if (!history) return null;
  const rows = [
    ...history.payments.map((p) => ({ id: p.id, at: p.createdAt, title: p.merchantShopName, note: p.status === 'FAILED' ? 'Failed' : p.status === 'REVERSED' ? 'Cancelled' : 'Paid on Postpaid', amount: p.amountPaise, credit: false, muted: p.status === 'FAILED' || p.status === 'REVERSED' })),
    ...history.repayments.map((r) => ({ id: r.id, at: r.createdAt, title: 'Repayment', note: 'Paid back', amount: r.amountPaise, credit: true, muted: false })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Card title="Transactions">
      {rows.length === 0 ? <Text style={ui.caption}>No transactions yet.</Text> : null}
      {rows.map((r) => (
        <View key={r.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, opacity: r.muted ? 0.55 : 1 }}>
          <View style={{ flex: 1 }}>
            <Text style={ui.label}>{r.title}</Text>
            <Text style={ui.caption}>{formatDate(r.at)} · {r.note}</Text>
          </View>
          <Text style={{ fontWeight: '800', color: r.credit ? '#175A2E' : colors.navy }}>{r.credit ? '−' : ''}{formatRupees(r.amount)}</Text>
        </View>
      ))}
    </Card>
  );
}

function QrScanner({ onScanned, onCancel }: { onScanned: (qr: string) => void; onCancel: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [manual, setManual] = useState('');
  const scanned = useRef(false);
  const granted = permission?.granted === true;
  const denied = permission ? !permission.granted && !permission.canAskAgain : false;

  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onCancel} accessibilityRole="button"><Text style={ui.link}>‹ Wallet</Text></Pressable>
      <Card title="Scan the shop's QR">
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
          <Notice tone="info" text="Camera access is off. Use the demo shop QR below, or allow the camera in phone settings." />
        ) : (
          <Button label="Allow camera" onPress={() => { void requestPermission(); }} />
        )}
      </Card>
      <Card title="No camera?">
        <Button label="Use demo shop QR (Shree Ganesh Kirana)" tone="secondary" onPress={() => onScanned(DEMO_SHOP_QR)} />
        <TextInput value={manual} onChangeText={setManual} placeholder="Or paste the shop's UPI QR text" autoCapitalize="none" style={ui.input} accessibilityLabel="QR text" />
        <Button label="Use this QR" tone="secondary" onPress={() => onScanned(manual.trim())} disabled={!manual.trim()} />
      </Card>
    </ScrollView>
  );
}

function PayScreen({ qr, onDone }: { qr: string; onDone: () => void }) {
  const [amountText, setAmountText] = useState('');
  const [state, setState] = useState<PayState | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const amountPaise = parseRupeesToPaise(amountText);

  const send = async () => {
    if (!amountPaise) return;
    // Reuse the attempt on "check again"; a new one only for a new payment.
    attempt.current ??= newAttempt();
    const { idempotencyKey, clientTxnId } = attempt.current;
    setState({ phase: 'sending' });
    const outcome = await submitWithRetry(
      () => customerApi.pay(qr, amountPaise, clientTxnId, idempotencyKey),
      { onRetry: (n) => setState({ phase: 'checking', attempt: n }) },
    );
    if (outcome.kind === 'ok') setState({ phase: 'done', payment: outcome.data });
    else if (outcome.kind === 'uncertain') setState({ phase: 'uncertain', message: outcome.message });
    else {
      attempt.current = null;
      setState({ phase: 'rejected', message: outcome.code === 'NOT_FOUND' ? 'This QR is not a shop on Udaan, or you have no Postpaid account.' : outcome.message });
    }
  };

  if (state) {
    return (
      <ScrollView contentContainerStyle={ui.screen}>
        <PaymentStatusCard state={state} onCheckAgain={send} onDone={onDone} />
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onDone} accessibilityRole="button"><Text style={ui.link}>‹ Wallet</Text></Pressable>
      <Card title="Pay with Postpaid">
        <Text style={ui.caption} numberOfLines={2}>Shop QR: {qr}</Text>
        <Text style={ui.label}>Amount (₹)</Text>
        <TextInput value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" placeholder="0" style={[ui.input, { fontSize: 24 }]} accessibilityLabel="Amount in rupees" />
        {amountText && !amountPaise ? <Notice text="Enter an amount like 120 or 120.50." /> : null}
        <Button label={amountPaise ? `Pay ${formatRupees(amountPaise)}` : 'Pay'} onPress={send} disabled={!amountPaise} />
      </Card>
    </ScrollView>
  );
}

function RepayScreen({ account, onDone }: { account: PostpaidAccount; onDone: () => void }) {
  const [amountText, setAmountText] = useState(String(account.outstandingPaise / 100));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info' | 'success'; text: string } | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const amountPaise = parseRupeesToPaise(amountText);

  const repay = async () => {
    if (!amountPaise) return;
    attempt.current ??= newAttempt();
    const { idempotencyKey, clientTxnId } = attempt.current;
    setBusy(true);
    setMessage(null);
    const outcome = await submitWithRetry(() => customerApi.repay(amountPaise, clientTxnId, idempotencyKey));
    setBusy(false);
    if (outcome.kind === 'ok') {
      attempt.current = null;
      setMessage({ tone: 'success', text: `Paid back ${formatRupees(amountPaise)}. You now owe ${formatRupees(outcome.data.account.outstandingPaise)}.` });
    } else if (outcome.kind === 'uncertain') {
      setMessage({ tone: 'info', text: "We couldn't confirm this repayment. Tap Repay again: it won't be taken twice." });
    } else {
      attempt.current = null;
      setMessage({ tone: 'error', text: outcome.code === 'OVERPAYMENT' ? `That is more than you owe (${formatRupees(account.outstandingPaise)}).` : outcome.message });
    }
  };

  return (
    <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onDone} accessibilityRole="button"><Text style={ui.link}>‹ Wallet</Text></Pressable>
      <Card title="Repay Postpaid">
        <Row label="You owe" value={formatRupees(account.outstandingPaise)} />
        <Text style={ui.label}>Amount (₹)</Text>
        <TextInput
          value={amountText}
          onChangeText={(t) => { setAmountText(t); attempt.current = null; }}
          keyboardType="decimal-pad"
          style={[ui.input, { fontSize: 24 }]}
          accessibilityLabel="Repayment amount in rupees"
        />
        <Text style={ui.caption}>Demo: repayment is simulated; no money moves.</Text>
        {message ? <Notice tone={message.tone} text={message.text} /> : null}
        {message?.tone === 'success'
          ? <Button label="Done" onPress={onDone} />
          : <Button label={busy ? 'Paying…' : amountPaise ? `Repay ${formatRupees(amountPaise)}` : 'Repay'} onPress={repay} disabled={!amountPaise || busy} />}
      </Card>
    </ScrollView>
  );
}
