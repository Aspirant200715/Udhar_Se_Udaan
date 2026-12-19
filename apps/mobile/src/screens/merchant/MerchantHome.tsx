import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { File } from 'expo-file-system';
import * as Speech from 'expo-speech';
import * as Network from 'expo-network';
import {
  EntrySource,
  LedgerEntryType,
  SyncState,
  type LedgerEntry,
  type MerchantCustomer,
  type VoiceExtraction,
} from '@udaan/shared';
import { api, newClientTxnId } from '../../api/client';
import { colors } from '../../ui/theme';
import { formatDate, formatRupees, parseRupeesToPaise } from './format';
import { VoiceReviewForm } from './VoiceReviewForm';
import { useAuth } from '../../auth/AuthContext';
import { offlineSqliteStore } from '../../offline/sqlite-store';
import { retryDelayMs, syncPendingOperations } from '../../offline/queue';
import type { LocalCustomer, OfflineOperation } from '../../offline/types';

type Tab = 'Speak' | 'Khata' | 'Credit' | 'Profile';
type Language = 'hi-IN' | 'kn-IN' | 'en-IN';
type MerchantSummary = {
  merchant: { shopName: string; city: string };
  totals: {
    customerCount: number;
    outstandingPaise: number;
    lateCustomerCount: number;
    pendingDraftCount: number;
  };
};
type CustomerPage = { items: MerchantCustomer[]; nextCursor: string | null };
type KhataDetail = {
  khata: MerchantCustomer;
  shopName: string;
  entries: Array<LedgerEntry & { allocations: Array<{ udhaarEntryId: string; amountPaise: number }> }>;
};
type WriteError = { message: string; retryable: boolean };
type WriteState = { busy: boolean; error: string | null; retry?: () => void };

const VOICE_LIMIT_MS = 30_000;
const AUDIO_BASE64_LIMIT = 900_000;
const LANGUAGES: Array<{ code: Language; label: string; hindi: string }> = [
  { code: 'hi-IN', label: 'हिन्दी', hindi: 'Hindi' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ', hindi: 'Kannada' },
  { code: 'en-IN', label: 'English', hindi: 'अंग्रेज़ी' },
];

export default function MerchantHome() {
  const auth = useAuth();
  const merchantId = auth.status === 'signedIn' ? auth.session.user.id : '';
  const [tab, setTab] = useState<Tab>('Speak');
  const [language, setLanguage] = useState<Language>('hi-IN');
  const [summary, setSummary] = useState<MerchantSummary | null>(null);
  const [customers, setCustomers] = useState<MerchantCustomer[]>([]);
  const [customerCursor, setCustomerCursor] = useState<string | null>(null);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [soundboxMessage, setSoundboxMessage] = useState<string | null>(null);
  const [write, setWrite] = useState<WriteState>({ busy: false, error: null });
  const [selectedCustomer, setSelectedCustomer] = useState<MerchantCustomer | null>(null);
  const [detail, setDetail] = useState<KhataDetail | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);
  const recordingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppingRecording = useRef(false);
  const recordingActive = useRef(false);
  const recordPressHeld = useRef(false);
  const [recording, setRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<VoiceExtraction | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [amountText, setAmountText] = useState('');
  const [entryType, setEntryType] = useState<typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT>(LedgerEntryType.UDHAAR);
  const [search, setSearch] = useState('');
  const [showCreateCustomer, setShowCreateCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerDisplayName, setNewCustomerDisplayName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [repaymentText, setRepaymentText] = useState('');
  const [networkConnected, setNetworkConnected] = useState<boolean | null>(null);
  const [localCustomers, setLocalCustomers] = useState<LocalCustomer[]>([]);
  const [offlineOperations, setOfflineOperations] = useState<OfflineOperation[]>([]);
  const [queueBusy, setQueueBusy] = useState(false);
  const queueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueRunning = useRef(false);
  const offlineOperationsRef = useRef(offlineOperations);
  const refreshDashboardRef = useRef<() => Promise<void>>(async () => undefined);
  offlineOperationsRef.current = offlineOperations;

  const refreshOfflineState = useCallback(async () => {
    if (!merchantId) return;
    const [local, operations] = await Promise.all([
      offlineSqliteStore.listLocalCustomers(merchantId),
      offlineSqliteStore.listOperations(merchantId),
    ]);
    setLocalCustomers(local);
    setOfflineOperations(operations);
  }, [merchantId]);

  const syncQueue = useCallback(async () => {
    if (!merchantId || queueRunning.current || networkConnected === false) return;
    queueRunning.current = true;
    setQueueBusy(true);
    try {
      const result = await syncPendingOperations(merchantId);
      await refreshOfflineState();
      if (result.syncedCount > 0) {
        await refreshDashboardRef.current();
        const syncedEntry = offlineOperationsRef.current.find((operation) =>
          operation.state === SyncState.PENDING && operation.kind !== 'CUSTOMER',
        );
        if (syncedEntry) {
          announce(`${syncedEntry.kind === 'REPAYMENT' ? 'Repayment' : 'Udhaar'} for ${syncedEntry.customerName} synced`);
        }
      }
      if (result.nextAttemptAt !== null) {
        if (queueTimer.current) clearTimeout(queueTimer.current);
        queueTimer.current = setTimeout(() => { void syncQueue(); }, Math.max(0, result.nextAttemptAt - Date.now()));
      }
    } finally {
      queueRunning.current = false;
      setQueueBusy(false);
    }
  }, [merchantId, networkConnected, refreshOfflineState]);

  async function refreshDashboard() {
    setLoading(true);
    setLoadError(null);
    const [merchantResponse, customerResponse] = await Promise.all([
      api<MerchantSummary>('/v1/merchants/me'),
      api<CustomerPage>('/v1/merchants/me/customers?limit=100'),
    ]);
    if (merchantResponse.ok) setSummary(merchantResponse.data);
    if (customerResponse.ok) {
      setCustomers(customerResponse.data.items);
      setCustomerCursor(customerResponse.data.nextCursor);
    }
    if (!merchantResponse.ok || !customerResponse.ok) {
      setLoadError([
        !merchantResponse.ok ? merchantResponse.error.message : null,
        !customerResponse.ok ? customerResponse.error.message : null,
      ].filter(Boolean).join(' · '));
    }
    setLoading(false);
  }
  refreshDashboardRef.current = refreshDashboard;

  async function loadMoreCustomers() {
    if (!customerCursor || customersLoading) return;
    setCustomersLoading(true);
    const response = await api<CustomerPage>(`/v1/merchants/me/customers?limit=100&cursor=${encodeURIComponent(customerCursor)}`);
    if (response.ok) {
      setCustomers((current) => [...current, ...response.data.items]);
      setCustomerCursor(response.data.nextCursor);
    } else {
      setLoadError(response.error.message);
    }
    setCustomersLoading(false);
  }

  const refreshDetail = useCallback(async (customer: MerchantCustomer) => {
    const response = await api<KhataDetail>(`/v1/ledger/khata/${customer.id}?limit=50`);
    if (!response.ok) {
      setLoadError(response.error.message);
      return;
    }
    setDetail(response.data);
    setSelectedCustomer(response.data.khata);
  }, []);

  useEffect(() => {
    void refreshDashboard();
    void refreshOfflineState().then(() => { void syncQueue(); });
    void Network.getNetworkStateAsync().then((state) => {
      setNetworkConnected(state.isConnected === true && state.isInternetReachable !== false);
    }).catch(() => setNetworkConnected(null));
    const subscription = Network.addNetworkStateListener((state) => {
      const connected = state.isConnected === true && state.isInternetReachable !== false;
      setNetworkConnected(connected);
      if (connected) void syncQueue();
    });
    return () => {
      if (recordingTimer.current) clearTimeout(recordingTimer.current);
      if (queueTimer.current) clearTimeout(queueTimer.current);
      subscription.remove();
      void Speech.stop();
    };
  }, [refreshDashboard, refreshOfflineState, syncQueue]);

  useEffect(() => {
    // A model suggestion is never an implicit selection: the merchant must tap a khata.
    setCustomerId('');
    setAmountText(extraction?.amountPaise === null || extraction?.amountPaise === undefined
      ? ''
      : (extraction.amountPaise / 100).toFixed(2).replace(/\.00$/u, ''));
    setEntryType(extraction?.type === LedgerEntryType.REPAYMENT ? LedgerEntryType.REPAYMENT : LedgerEntryType.UDHAAR);
  }, [extraction]);

  const filteredCustomers = useMemo(() => {
    const serverIds = new Set(customers.map((customer) => customer.id));
    const pendingCustomers = localCustomers
      .filter((customer) => !customer.serverId || !serverIds.has(customer.serverId))
      .map((customer) => ({
        id: customer.serverId ?? customer.localId,
        merchantId,
        customerId: customer.localId,
        displayName: customer.payload.displayName,
        customerName: customer.payload.name,
        customerPhone: customer.payload.phone,
        outstandingPaise: 0 as const,
        lastEntryAt: null,
        offlineLocalId: customer.localId,
        syncState: customer.state,
        syncError: customer.errorMessage,
      }));
    const allCustomers = [...customers, ...pendingCustomers];
    const q = search.trim().toLocaleLowerCase('en-IN');
    if (!q) return allCustomers;
    return allCustomers.filter((customer) =>
      `${customer.displayName} ${customer.customerName} ${customer.customerPhone}`.toLocaleLowerCase('en-IN').includes(q),
    );
  }, [customers, localCustomers, merchantId, search]);

  function announce(message: string) {
    setSoundboxMessage(message);
    try {
      Speech.speak(message, { language, rate: 0.9 });
    } catch {
      // Keep the visual soundbox confirmation even if device speech synthesis is unavailable.
    }
  }

  async function runWrite(action: () => Promise<WriteError | null>, onSuccess: () => void) {
    setWrite({ busy: true, error: null });
    let error: WriteError | null;
    try {
      error = await action();
    } catch {
      error = { message: 'Network error. Check your connection and retry.', retryable: true };
    }
    if (error) {
      setWrite({
        busy: false,
        error: error.message,
        ...(error.retryable ? { retry: () => { void runWrite(action, onSuccess); } } : {}),
      });
      return;
    }
    setWrite({ busy: false, error: null });
    onSuccess();
    await refreshDashboard();
    if (selectedCustomer) await refreshDetail(selectedCustomer);
  }

  async function startRecording() {
    if (recording || voiceBusy || write.busy) return;
    setVoiceError(null);
    setExtraction(null);
    stoppingRecording.current = false;
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setVoiceError('Microphone permission is needed. Allow it in Settings, or enter the transaction manually.');
        return;
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordingActive.current = true;
      setRecording(true);
      recordingTimer.current = setTimeout(() => { void stopRecording(true); }, VOICE_LIMIT_MS);
      if (!recordPressHeld.current) void stopRecording();
    } catch {
      setVoiceError('Could not start the microphone. Please enter the transaction manually.');
      setRecording(false);
    }
  }

  async function stopRecording(autoStopped = false) {
    if (stoppingRecording.current || !recordingActive.current) return;
    stoppingRecording.current = true;
    recordingActive.current = false;
    if (recordingTimer.current) clearTimeout(recordingTimer.current);
    setRecording(false);
    setVoiceBusy(true);
    setVoiceError(null);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error('Recording is unavailable');
      const audioBase64 = await new File(uri).base64();
      if (audioBase64.length > AUDIO_BASE64_LIMIT) {
        throw new Error('This recording is too large to upload. Try a shorter recording or enter it manually.');
      }
      const response = await api<VoiceExtraction>('/v1/voice/extract', {
        method: 'POST',
        body: { audioBase64, mimeType: 'audio/mp4', languageHint: language },
      });
      if (!response.ok) throw new Error(response.error.message);
      setExtraction(response.data);
      setEntryType(response.data.type === LedgerEntryType.REPAYMENT ? LedgerEntryType.REPAYMENT : LedgerEntryType.UDHAAR);
      if (autoStopped) setVoiceError('Recording stopped at 30 seconds. Review the transcript before saving.');
    } catch (error) {
      setVoiceError(error instanceof Error ? error.message : 'Voice extraction failed. Enter the transaction manually.');
    } finally {
      setVoiceBusy(false);
      stoppingRecording.current = false;
      try {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      } catch {
        // Ignore audio-mode cleanup failure; the next recording reconfigures it.
      }
    }
  }

  function submitVoiceEntry() {
    const customer = filteredCustomers.find((item) => item.id === customerId);
    const candidate = extraction?.candidates.find((item) => item.merchantCustomerId === customerId);
    const amountPaise = parseRupeesToPaise(amountText);
    if (!customer && !candidate) return setVoiceError('Choose a customer before confirming.');
    if (amountPaise === null) return setVoiceError('Enter a valid amount greater than ₹0, up to two decimal places.');
    const txnId = newClientTxnId().replace(/-/gu, '');
    const transcript = extraction?.transcript.trim() || undefined;
    const merchantCustomerId = customer?.id ?? candidate!.merchantCustomerId;
    const customerDisplayName = customer?.displayName ?? candidate!.displayName;
    const localCustomerId = customer && 'offlineLocalId' in customer
      ? String(customer.offlineLocalId)
      : undefined;
    if (!merchantId) return setVoiceError('Sign in before saving this entry.');
    void runWrite(async () => {
      await offlineSqliteStore.enqueueLedger({
        merchantId,
        operationId: txnId,
        kind: entryType,
        ...(localCustomerId ? { localCustomerId } : { merchantCustomerId }),
        customerName: customerDisplayName,
        clientTxnId: txnId,
        payload: {
          type: entryType,
          amountPaise,
          source: extraction ? EntrySource.VOICE : EntrySource.MANUAL,
          ...(transcript ? { transcript } : {}),
        },
        createdAt: Date.now(),
      });
      await refreshOfflineState();
      if (networkConnected !== false) void syncQueue();
      return null;
    }, () => {
      setExtraction(null);
      setAmountText('');
      setCustomerId('');
      setVoiceError(null);
    });
  }

  function recordDetailRepayment() {
    if (!selectedCustomer) return;
    const amountPaise = parseRupeesToPaise(repaymentText);
    if (amountPaise === null) {
      setLoadError('Enter a repayment amount greater than ₹0, up to two decimal places.');
      return;
    }
    const txnId = newClientTxnId().replace(/-/gu, '');
    const message = `${formatRupees(amountPaise)} repayment received from ${selectedCustomer.displayName}`;
    const localCustomerId = 'offlineLocalId' in selectedCustomer
      ? String(selectedCustomer.offlineLocalId)
      : undefined;
    if (!merchantId) return setLoadError('Sign in before saving this entry.');
    void runWrite(async () => {
      await offlineSqliteStore.enqueueLedger({
        merchantId,
        operationId: txnId,
        kind: 'REPAYMENT',
        ...(localCustomerId ? { localCustomerId } : { merchantCustomerId: selectedCustomer.id }),
        customerName: selectedCustomer.displayName,
        clientTxnId: txnId,
        payload: { type: LedgerEntryType.REPAYMENT, amountPaise, source: EntrySource.MANUAL },
        createdAt: Date.now(),
      });
      await refreshOfflineState();
      if (networkConnected !== false) void syncQueue();
      return null;
    }, () => { setRepaymentText(''); setLoadError(null); });
  }

  function createCustomer() {
    const phone = newCustomerPhone.trim();
    const digits = phone.replace(/[\s+-]/gu, '');
    if (!/^(?:91)?[6-9]\d{9}$/u.test(digits)) {
      setLoadError('Enter a valid Indian mobile number, for example 9876543210.');
      return;
    }
    const normalizedPhone = `+91${digits.length === 12 ? digits.slice(2) : digits}`;
    const txnId = newClientTxnId().replace(/-/gu, '');
    const localCustomerId = txnId;
    const customerPayload = {
      phone: normalizedPhone,
      name: newCustomerName.trim(),
      displayName: newCustomerDisplayName.trim() || newCustomerName.trim(),
    };
    if (!merchantId) return setLoadError('Sign in before saving this customer.');
    void runWrite(async () => {
      await offlineSqliteStore.enqueueCustomer(
        merchantId,
        localCustomerId,
        txnId,
        customerPayload,
        Date.now(),
      );
      await refreshOfflineState();
      if (networkConnected !== false) void syncQueue();
      setShowCreateCustomer(false);
      setNewCustomerName('');
      setNewCustomerDisplayName('');
      setNewCustomerPhone('');
      return null;
    }, () => { setLoadError(null); });
  }

  function openCustomer(customer: MerchantCustomer & { offlineLocalId?: string }) {
    setSelectedCustomer(customer);
    setDetail(null);
    setLoadError(null);
    setTab('Khata');
    if (customer.offlineLocalId) {
      setDetail({ khata: customer, shopName: summary?.merchant.shopName ?? '', entries: [] });
    } else {
      void refreshDetail(customer);
    }
  }

  async function retryQueued(operation: OfflineOperation) {
    await offlineSqliteStore.retry(operation.id, merchantId);
    await refreshOfflineState();
    void syncQueue();
  }

  async function searchCustomersOnServer() {
    const query = search.trim();
    if (!query) {
      await refreshDashboard();
      return;
    }
    const response = await api<CustomerPage>(`/v1/merchants/me/customers?limit=100&search=${encodeURIComponent(query)}`);
    if (response.ok) {
      setCustomers((current) => {
        const byId = new Map(current.map((customer) => [customer.id, customer]));
        response.data.items.forEach((customer) => byId.set(customer.id, customer));
        return [...byId.values()];
      });
    } else {
      setLoadError(response.error.message);
    }
  }

  const tabLabels: Record<Tab, string> = {
    Speak: 'Speak',
    Khata: 'Khata',
    Credit: 'Credit',
    Profile: 'Profile',
  };

  if (loading && !summary) {
    return <View style={s.center}><ActivityIndicator color={colors.blue} /><Text style={s.loadingText}>Loading your shop… / दुकान लोड हो रही है…</Text></View>;
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.shopBar}>
        <View style={{ flex: 1 }}>
          <Text style={s.shopName}>{summary?.merchant.shopName ?? 'My shop'}</Text>
          <Text style={s.shopCity}>{summary?.merchant.city ?? ''}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh dashboard" onPress={() => void refreshDashboard()} style={s.refreshButton}>
          <Text style={s.refreshText}>Refresh</Text>
        </Pressable>
      </View>
      {soundboxMessage ? (
        <View style={s.soundbox} accessibilityLiveRegion="polite">
          <Text style={s.soundboxIcon}>🔊</Text>
          <Text style={s.soundboxText}>{soundboxMessage}</Text>
          <Pressable onPress={() => setSoundboxMessage(null)} accessibilityLabel="Dismiss soundbox message"><Text style={s.dismiss}>×</Text></Pressable>
        </View>
      ) : null}
      {loadError ? <Notice message={loadError} onClose={() => setLoadError(null)} /> : null}
      <View style={s.syncBar} accessibilityLiveRegion="polite">
        <Text style={s.syncText}>
          {networkConnected === false ? '● Offline · entries saved on this device / ऑफ़लाइन · एंट्री डिवाइस में सुरक्षित' :
            queueBusy ? '◌ Syncing saved entries… / सिंक हो रहा है…' :
              '● Online · server balance is authoritative / ऑनलाइन · सर्वर बैलेंस आधिकारिक है'}
        </Text>
      </View>
      {offlineOperations.length ? (
        <View style={s.queuePanel}>
          <Text style={s.queueTitle}>Saved on this device ({offlineOperations.length}) · not in balance</Text>
          {offlineOperations.map((operation) => (
            <View key={operation.id} style={s.queueRow}>
              <Text style={s.queueText}>
                {operation.kind === 'CUSTOMER' ? 'New khata' : operation.kind === 'REPAYMENT' ? 'Repayment' : 'Udhaar'} · {operation.customerName}
                {' · '}{operation.state === SyncState.PENDING ? 'Pending sync' : operation.state}
                {operation.errorMessage ? ` · ${operation.errorMessage}` : ''}
              </Text>
              {operation.state === SyncState.FAILED || operation.state === SyncState.CONFLICTED ? (
                <Pressable onPress={() => { void retryQueued(operation); }} accessibilityRole="button">
                  <Text style={s.linkText}>Retry</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {offlineOperations.some((operation) => operation.state === SyncState.PENDING) ? (
            <Pressable onPress={() => { void syncQueue(); }} accessibilityRole="button"><Text style={s.linkText}>Sync now</Text></Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={s.content}>
        {tab === 'Speak' ? (
          <ScrollView contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
            <Text style={s.heading}>Speak your khata</Text>
            <Text style={s.subtitle}>Hold to record up to 30 seconds. / ३० सेकंड तक बोलने के लिए दबाकर रखें।</Text>
            <View style={s.languageRow}>
              {LANGUAGES.map((item) => (
                <Pill key={item.code} label={item.label} active={language === item.code} onPress={() => setLanguage(item.code)} />
              ))}
            </View>
            <Pressable
              onPressIn={() => { recordPressHeld.current = true; void startRecording(); }}
              onPressOut={() => { recordPressHeld.current = false; if (recordingActive.current) void stopRecording(); }}
              disabled={voiceBusy || write.busy}
              accessibilityRole="button"
              accessibilityLabel={recording ? 'Recording. Release to stop' : 'Hold to record a voice transaction'}
              accessibilityState={{ disabled: voiceBusy || write.busy }}
              style={[s.recordButton, recording && s.recordingButton, (voiceBusy || write.busy) && s.disabled]}
            >
              {voiceBusy ? <ActivityIndicator color={colors.white} /> : <Text style={s.recordIcon}>{recording ? '■' : '🎙'}</Text>}
              <Text style={s.recordLabel}>{recording ? `Recording ${Math.min(30, Math.floor(recorderState.durationMillis / 1000))} / 30s · release to stop` : voiceBusy ? 'Transcribing… / सुन रहे हैं…' : 'Hold to talk / बोलने के लिए दबाएँ'}</Text>
            </Pressable>
            {recording ? <Text style={s.helper}>Recording stops automatically at 30 seconds.</Text> : null}
            {voiceError ? <Notice message={voiceError} onClose={() => setVoiceError(null)} /> : null}
            {voiceBusy ? <Text style={s.helper}>Transcribing audio… / आवाज़ को समझ रहे हैं…</Text> : null}
            {extraction || voiceError ? (
              <VoiceReviewForm
                extraction={extraction}
                customers={filteredCustomers}
                customerId={customerId}
                amountText={amountText}
                entryType={entryType}
                busy={write.busy}
                error={write.error ?? (!extraction ? voiceError : null)}
                retry={write.retry}
                onCustomerChange={setCustomerId}
                onAmountChange={setAmountText}
                onTypeChange={setEntryType}
                onConfirm={submitVoiceEntry}
              />
            ) : null}
            {!extraction && !voiceError ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>How it works / यह कैसे काम करता है</Text>
                <Text style={s.bodyText}>Your voice becomes a draft suggestion. Choose the customer, check the amount and transaction type, then confirm. Nothing is written until you confirm.</Text>
                <Text style={s.bodyTextHindi}>आवाज़ पहले सुझाव बनेगी। ग्राहक, राशि और लेन-देन जाँचकर पुष्टि करें।</Text>
                <Text style={s.caption}>You can also review and enter everything manually if the microphone or service is unavailable.</Text>
              </View>
            ) : null}
          </ScrollView>
        ) : null}

        {tab === 'Khata' ? (
          <ScrollView contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
            <Text style={s.heading}>{selectedCustomer ? selectedCustomer.displayName : 'Khata / खाते'}</Text>
            {selectedCustomer ? (
              <>
                <Pressable onPress={() => { setSelectedCustomer(null); setDetail(null); setLoadError(null); }} style={s.backButton}><Text style={s.linkText}>‹ All customers / सभी ग्राहक</Text></Pressable>
                {!detail ? <ActivityIndicator color={colors.blue} /> : (
                  <>
                    <View style={s.balanceCard}>
                      <Text style={s.caption}>Current balance / मौजूदा बकाया</Text>
                      <Text style={s.balanceAmount}>{formatRupees(detail.khata.outstandingPaise)}</Text>
                      <Text style={s.caption}>{detail.khata.customerPhone}</Text>
                    </View>
                    <View style={s.card}>
                      <Text style={s.cardTitle}>Record repayment / भुगतान दर्ज करें</Text>
                      <TextInput value={repaymentText} onChangeText={setRepaymentText} keyboardType="decimal-pad" placeholder="Amount in ₹" style={s.input} accessibilityLabel="Repayment amount in rupees" />
                      <ActionButton label={write.busy ? 'Saving…' : 'Record repayment'} busy={write.busy} onPress={recordDetailRepayment} />
                      {write.error ? <RetryNotice message={write.error} retry={write.retry} /> : null}
                    </View>
                    <Text style={s.sectionTitle}>History / इतिहास</Text>
                    {detail.entries.length ? detail.entries.map((entry) => <EntryRow key={entry.id} entry={entry} />) : <EmptyState title="No entries yet / अभी कोई एंट्री नहीं" />}
                  </>
                )}
              </>
            ) : (
              <>
                <SummaryCards summary={summary} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  onSubmitEditing={() => { void searchCustomersOnServer(); }}
                  returnKeyType="search"
                  placeholder="Search name or phone / खोजें"
                  style={s.input}
                  accessibilityLabel="Search customers"
                />
                <ActionButton label={showCreateCustomer ? 'Cancel / रद्द करें' : '＋ Add customer / ग्राहक जोड़ें'} onPress={() => { setShowCreateCustomer((value) => !value); setLoadError(null); }} />
                {showCreateCustomer ? (
                  <View style={s.card}>
                    <Text style={s.cardTitle}>New customer / नया ग्राहक</Text>
                    <TextInput value={newCustomerName} onChangeText={setNewCustomerName} placeholder="Customer legal name" style={s.input} accessibilityLabel="Customer legal name" />
                    <TextInput value={newCustomerDisplayName} onChangeText={setNewCustomerDisplayName} placeholder="Khata name (e.g. Sunita didi)" style={s.input} accessibilityLabel="Khata display name" />
                    <TextInput value={newCustomerPhone} onChangeText={setNewCustomerPhone} placeholder="+91 98765 43210" keyboardType="phone-pad" style={s.input} accessibilityLabel="Customer phone" />
                    <ActionButton label={write.busy ? 'Saving…' : 'Create khata'} busy={write.busy} onPress={createCustomer} />
                    {write.error ? <RetryNotice message={write.error} retry={write.retry} /> : null}
                  </View>
                ) : null}
                {filteredCustomers.length ? filteredCustomers.map((customer) => (
                  <Pressable key={customer.id} onPress={() => openCustomer(customer)} style={s.customerRow} accessibilityRole="button">
                    <View style={{ flex: 1 }}>
                      <Text style={s.customerName}>{customer.displayName}</Text>
                    <Text style={s.caption}>{customer.customerPhone} · {'offlineLocalId' in customer
                      ? String(('syncError' in customer ? customer.syncError : null) ?? ('syncState' in customer ? customer.syncState : 'Pending'))
                      : formatDate(customer.lastEntryAt)}</Text>
                    </View>
                    <View style={s.rightAlign}>
                      <Text style={s.customerBalance}>{formatRupees(customer.outstandingPaise)}</Text>
                      <Text style={s.caption}>›</Text>
                    </View>
                  </Pressable>
                )) : <EmptyState title={search ? 'No matching customers / ग्राहक नहीं मिले' : 'No customers yet / अभी कोई ग्राहक नहीं'} />}
                {customerCursor ? <ActionButton label={customersLoading ? 'Loading…' : 'Load more customers / और ग्राहक'} busy={customersLoading} onPress={() => { void loadMoreCustomers(); }} /> : null}
              </>
            )}
          </ScrollView>
        ) : null}

        {tab === 'Credit' ? (
          <ScrollView contentContainerStyle={s.scrollContent}>
            <Text style={s.heading}>Shop credit / दुकान की साख</Text>
            <Text style={s.subtitle}>Your verified khata activity / आपके खाते की जानकारी</Text>
            <SummaryCards summary={summary} />
            <View style={s.card}>
              <Text style={s.cardTitle}>What these numbers mean / इनका अर्थ</Text>
              <Text style={s.bodyText}>Outstanding and late-customer counts come from the server. Late is an aging indicator, not a contractual due date.</Text>
              <Text style={s.bodyTextHindi}>बकाया राशि और देर वाले ग्राहकों की संख्या सर्वर से आती है। यह जानकारी ऋण मंज़ूरी नहीं है।</Text>
              <Text style={s.caption}>On-time and due-soon totals are not available from the API yet.</Text>
              <Text style={s.caption}>Credit shortlist is not available yet. No credit score or approval is calculated on this device.</Text>
            </View>
          </ScrollView>
        ) : null}

        {tab === 'Profile' ? (
          <ScrollView contentContainerStyle={s.scrollContent}>
            <Text style={s.heading}>Shop profile / दुकान प्रोफ़ाइल</Text>
            <View style={s.card}>
              <Text style={s.fieldLabel}>Shop name / दुकान</Text>
              <Text style={s.bodyText}>{summary?.merchant.shopName ?? '—'}</Text>
              <Text style={s.fieldLabel}>City / शहर</Text>
              <Text style={s.bodyText}>{summary?.merchant.city ?? '—'}</Text>
              <Text style={s.fieldLabel}>Voice & soundbox language / भाषा</Text>
              <View style={s.languageRow}>
                {LANGUAGES.map((item) => <Pill key={item.code} label={item.label} active={language === item.code} onPress={() => setLanguage(item.code)} />)}
              </View>
            </View>
            <Text style={s.caption}>Your shop information is read from the server. / दुकान की जानकारी सर्वर से है।</Text>
          </ScrollView>
        ) : null}
      </View>
      <View style={s.tabBar}>
        {(['Speak', 'Khata', 'Credit', 'Profile'] as Tab[]).map((item) => (
          <Pressable key={item} onPress={() => { setTab(item); setLoadError(null); }} style={s.tabButton} accessibilityRole="tab" accessibilityState={{ selected: tab === item }}>
            <Text style={[s.tabText, tab === item && s.tabTextActive]}>{tabLabels[item]}</Text>
          </Pressable>
        ))}
      </View>
    </KeyboardAvoidingView>
  );
}

function SummaryCards({ summary }: { summary: MerchantSummary | null }) {
  return (
    <View style={s.summaryRow}>
      <Metric label="Customers" value={String(summary?.totals.customerCount ?? '—')} />
      <Metric label="Outstanding" value={summary ? formatRupees(summary.totals.outstandingPaise) : '—'} />
      <Metric label="Late · 30d" value={String(summary?.totals.lateCustomerCount ?? '—')} />
      <Metric label="Drafts" value={String(summary?.totals.pendingDraftCount ?? '—')} />
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={s.metric}><Text style={s.metricValue}>{value}</Text><Text style={s.metricLabel}>{label}</Text></View>;
}

function Pill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.pill, active && s.pillActive]} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <Text style={[s.pillText, active && s.pillTextActive]}>{label}</Text>
    </Pressable>
  );
}

function ActionButton({ label, onPress, busy = false }: { label: string; onPress: () => void; busy?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} style={[s.actionButton, busy && s.disabled]}>
      {busy ? <ActivityIndicator color={colors.white} /> : <Text style={s.actionButtonText}>{label}</Text>}
    </Pressable>
  );
}

function Notice({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <View style={s.notice} accessibilityLiveRegion="polite">
      <Text style={s.noticeText}>{message}</Text>
      <Pressable onPress={onClose} accessibilityLabel="Dismiss message"><Text style={s.dismiss}>×</Text></Pressable>
    </View>
  );
}

function RetryNotice({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <View style={s.retryBox}>
      <Text style={s.noticeText}>{message}</Text>
      {retry ? <Pressable onPress={retry} accessibilityRole="button" style={s.retryButton}><Text style={s.linkText}>Retry / फिर कोशिश करें</Text></Pressable> : null}
    </View>
  );
}

function EmptyState({ title }: { title: string }) {
  return <View style={s.empty}><Text style={s.emptyText}>{title}</Text></View>;
}

function EntryRow({ entry }: { entry: LedgerEntry }) {
  const label = entry.type === LedgerEntryType.REPAYMENT
    ? 'Repayment / भुगतान'
    : entry.type === LedgerEntryType.UDHAAR
      ? 'Udhaar / उधार'
      : 'Adjustment / सुधार';
  const status = entry.status === 'PENDING_CONFIRMATION'
    ? 'Pending confirmation / पुष्टि बाकी'
    : entry.status === 'REVERSED'
      ? 'Reversed / रद्द'
      : entry.status === 'DISCARDED'
        ? 'Discarded / हटाया गया'
        : entry.customerAck === 'DISPUTED'
          ? 'Disputed / विवाद'
          : entry.customerAck === 'ACKNOWLEDGED'
            ? 'Acknowledged / स्वीकार'
            : 'Confirmed / पुष्टि हुई';
  return (
    <View style={s.entryRow}>
      <View style={{ flex: 1 }}>
        <Text style={s.customerName}>{label}</Text>
        <Text style={s.caption}>{formatDate(entry.createdAt)} · {status}</Text>
      </View>
      <Text style={s.customerBalance}>{formatRupees(entry.amountPaise)}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.surface },
  loadingText: { color: colors.muted, marginTop: 12, textAlign: 'center' },
  shopBar: { backgroundColor: colors.white, borderBottomColor: colors.line, borderBottomWidth: 1, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center' },
  shopName: { color: colors.navy, fontWeight: '800', fontSize: 17 },
  shopCity: { color: colors.muted, fontSize: 12, marginTop: 2 },
  syncBar: { backgroundColor: '#EEF4FF', borderBottomColor: colors.line, borderBottomWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  syncText: { color: colors.navy, fontSize: 11, fontWeight: '700', textAlign: 'center' },
  queuePanel: { backgroundColor: '#FFF8E8', borderBottomColor: '#EAD9A8', borderBottomWidth: 1, padding: 10, gap: 6, maxHeight: 150 },
  queueTitle: { color: colors.navy, fontSize: 12, fontWeight: '800' },
  queueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  queueText: { color: colors.ink, fontSize: 11, flex: 1 },
  refreshButton: { paddingHorizontal: 12, paddingVertical: 8 },
  refreshText: { color: colors.blue, fontWeight: '700' },
  content: { flex: 1 },
  scrollContent: { padding: 16, gap: 12, paddingBottom: 28 },
  heading: { color: colors.navy, fontSize: 24, fontWeight: '800' },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  languageRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  recordButton: { minHeight: 100, borderRadius: 20, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', padding: 14 },
  recordingButton: { backgroundColor: colors.danger },
  recordIcon: { fontSize: 28, color: colors.white, marginBottom: 5 },
  recordLabel: { color: colors.white, fontWeight: '800', textAlign: 'center' },
  helper: { color: colors.muted, fontSize: 13, textAlign: 'center' },
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 17 },
  caption: { color: colors.muted, fontSize: 12 },
  fieldLabel: { color: colors.ink, fontWeight: '700', fontSize: 14, marginTop: 4 },
  input: { minHeight: 48, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 12, color: colors.ink },
  pill: { borderRadius: 20, borderColor: colors.line, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  pillTextActive: { color: colors.white },
  actionButton: { minHeight: 48, borderRadius: 12, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  actionButtonText: { color: colors.white, fontWeight: '800', textAlign: 'center' },
  disabled: { opacity: 0.65 },
  bodyText: { color: colors.ink, fontSize: 14, lineHeight: 21 },
  bodyTextHindi: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  summaryRow: { flexDirection: 'row', gap: 6 },
  metric: { flex: 1, minHeight: 72, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, padding: 8, justifyContent: 'center' },
  metricValue: { color: colors.navy, fontSize: 14, fontWeight: '800' },
  metricLabel: { color: colors.muted, fontSize: 10, marginTop: 4 },
  customerRow: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center' },
  customerName: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  customerBalance: { color: colors.navy, fontWeight: '800', fontSize: 15 },
  rightAlign: { alignItems: 'flex-end', gap: 2 },
  empty: { padding: 28, alignItems: 'center', borderRadius: 14, borderColor: colors.line, borderWidth: 1, borderStyle: 'dashed' },
  emptyText: { color: colors.muted, textAlign: 'center' },
  balanceCard: { backgroundColor: colors.navy, borderRadius: 18, padding: 18, gap: 5 },
  balanceAmount: { color: colors.white, fontSize: 30, fontWeight: '800' },
  sectionTitle: { color: colors.navy, fontWeight: '800', fontSize: 18, marginTop: 8 },
  entryRow: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 12, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  backButton: { alignSelf: 'flex-start', paddingVertical: 4 },
  linkText: { color: colors.blue, fontWeight: '700' },
  tabBar: { minHeight: 58, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.line, flexDirection: 'row', paddingBottom: Platform.OS === 'ios' ? 8 : 0 },
  tabButton: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 10 },
  tabText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: colors.blue, fontWeight: '800' },
  soundbox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#E5F5EA', paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#B9DEC4' },
  soundboxIcon: { fontSize: 19 },
  soundboxText: { flex: 1, color: '#175A2E', fontWeight: '700', fontSize: 13 },
  dismiss: { fontSize: 22, color: colors.muted, paddingHorizontal: 6 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', borderRadius: 12, backgroundColor: '#FFF1EF', borderColor: '#E6B7B1', borderWidth: 1, padding: 12 },
  noticeText: { color: colors.danger, flex: 1, fontSize: 13, lineHeight: 19 },
  retryBox: { borderRadius: 10, backgroundColor: '#FFF1EF', padding: 10, gap: 6 },
  retryButton: { alignSelf: 'flex-start', paddingVertical: 4 },
});
