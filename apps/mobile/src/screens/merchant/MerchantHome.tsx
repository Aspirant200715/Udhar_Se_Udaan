import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import * as Speech from 'expo-speech';
import { Icon } from '../../ui/Icon';
import { LANGS, useI18n } from '../../i18n';
import { Header, TabBar } from '../../ui/Chrome';
import { Text, TextInput } from '../../ui/Text';
import { useBack } from '../../ui/useBack';
import {
  EntrySource,
  LedgerEntryType,
  SyncState,
  type LedgerEntry,
  type MerchantCustomer,
} from '@udaan/shared';
import { api, newClientTxnId } from '../../api/client';
import { colors, shadow } from '../../ui/theme';
import { formatDate, formatRupees, parseRupeesToPaise } from './format';
import { VoiceReviewForm } from './VoiceReviewForm';
import { useAuth } from '../../auth/AuthContext';
import { offlineSqliteStore } from '../../offline/sqlite-store';
import type { OfflineOperation } from '../../offline/types';
import { useOfflineQueue } from '../../offline/useOfflineQueue';
import { CreditTab } from './CreditTab';
import { KhataScanView, type ScannedDraftSave } from './KhataScanView';
import { useVoiceRecorder } from './useVoiceRecorder';
import { useMerchantData, type KhataDetail, type MerchantSummary } from './useMerchantData';

type Tab = 'Speak' | 'Khata' | 'Credit' | 'Profile';
type Language = 'hi-IN' | 'kn-IN' | 'en-IN';
type WriteError = { message: string; retryable: boolean };
type WriteState = { busy: boolean; error: string | null; retry?: () => void };


export default function MerchantHome() {
  const auth = useAuth();
  const ownerUserId = auth.status === 'signedIn' ? auth.session.user.id : '';
  const merchantData = useMerchantData();
  const {
    summary,
    customers,
    setCustomers,
    customerCursor,
    customersLoading,
    loading,
    loadError,
    setLoadError,
    refreshDashboard,
    loadMoreCustomers,
    refreshDetail,
  } = merchantData;
  const { t, lang, setLang, speech } = useI18n();
  const [tab, setTab] = useState<Tab>('Speak');
  // Voice language (what the shopkeeper speaks) starts as the app language and can differ from it.
  const [language, setLanguage] = useState<Language>(speech);
  // Changing the app language also moves voice to it; the Speak tab can still pick another.
  useEffect(() => setLanguage(speech), [speech]);
  const [soundboxMessage, setSoundboxMessage] = useState<string | null>(null);
  const [write, setWrite] = useState<WriteState>({ busy: false, error: null });
  const [selectedCustomer, setSelectedCustomer] = useState<MerchantCustomer | null>(null);
  const [detail, setDetail] = useState<KhataDetail | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  useBack(scanOpen || !!selectedCustomer || tab !== 'Speak', () => {
    if (scanOpen) setScanOpen(false);
    else if (selectedCustomer) { setSelectedCustomer(null); setDetail(null); }
    else setTab('Speak');
  });
  const [customerId, setCustomerId] = useState('');
  const [amountText, setAmountText] = useState('');
  const [entryType, setEntryType] = useState<typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT>(LedgerEntryType.UDHAAR);
  const [search, setSearch] = useState('');
  const [showCreateCustomer, setShowCreateCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerDisplayName, setNewCustomerDisplayName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [repaymentText, setRepaymentText] = useState('');
  const voice = useVoiceRecorder(language, write.busy);
  const {
    recording,
    recorderState,
    voiceBusy,
    voiceError,
    setVoiceError,
    extraction,
    setExtraction,
    onPressIn,
    onPressOut,
  } = voice;
  const languageRef = useRef(language);
  languageRef.current = language;
  const selectedRef = useRef(selectedCustomer);
  selectedRef.current = selectedCustomer;
  const afterQueueSync = useCallback(async (operations: Array<{ kind: OfflineOperation['kind']; customerName: string }>) => {
    await refreshDashboard();
    // The open khata changed on the server once its queued entry synced: reload it (ignore if the user moved on).
    const open = selectedRef.current;
    if (open && !('offlineLocalId' in open)) {
      const fresh = await refreshDetail(open);
      if (fresh && selectedRef.current?.id === open.id) {
        setDetail(fresh);
        setSelectedCustomer(fresh.khata);
      }
    }
    for (const operation of operations) {
      if (operation.kind === 'CUSTOMER') continue;
      const message = t(operation.kind === 'REPAYMENT' ? 'Repayment for {name} synced' : 'Udhaar for {name} synced', { name: operation.customerName });
      setSoundboxMessage(message);
      try { Speech.speak(message, { language: languageRef.current, rate: 0.9 }); } catch { /* visual notice remains */ }
    }
  }, [refreshDashboard, refreshDetail, t]);
  const offlineQueue = useOfflineQueue(ownerUserId, afterQueueSync);
  const {
    networkConnected,
    localCustomers,
    offlineOperations,
    queueBusy,
    queueError,
    refreshOfflineState,
    syncQueue,
    retryQueued,
  } = offlineQueue;

  useEffect(() => {
    void refreshDashboard();
    return () => {
      void Speech.stop();
    };
  }, [refreshDashboard]);

  useEffect(() => {
    // Only a khata the AI (or an exact, unique name) is sure about is preselected; the shopkeeper still
    // sees the name and must tap Save. Same-name matches are never preselected.
    setCustomerId(extraction?.suggestedCustomerId ?? '');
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
        merchantId: summary?.merchant.id ?? '',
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
  }, [customers, localCustomers, search, summary?.merchant.id]);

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

  async function saveScannedEntry(draft: ScannedDraftSave): Promise<string | null> {
    if (!ownerUserId) return t('Sign in before saving this entry.');
    const txnId = newClientTxnId().replace(/-/gu, '');
    try {
      await offlineSqliteStore.enqueueLedger({
        ownerUserId,
        operationId: txnId,
        kind: draft.type,
        ...(draft.localCustomerId ? { localCustomerId: draft.localCustomerId } : { merchantCustomerId: draft.merchantCustomerId }),
        customerName: draft.customerDisplayName,
        clientTxnId: txnId,
        payload: {
          type: draft.type,
          amountPaise: draft.amountPaise,
          source: EntrySource.MANUAL,
          transcript: draft.transcript,
        },
        createdAt: Date.now(),
      });
      await refreshOfflineState();
      if (networkConnected !== false) void syncQueue();
      return null;
    } catch {
      return t('Could not save this entry. Please try again.');
    }
  }

  function submitVoiceEntry() {
    const customer = filteredCustomers.find((item) => item.id === customerId);
    const candidate = extraction?.candidates.find((item) => item.merchantCustomerId === customerId);
    const amountPaise = parseRupeesToPaise(amountText);
    if (!customer && !candidate) return setVoiceError(t('Choose a customer before confirming.'));
    if (amountPaise === null) return setVoiceError(t('Enter a valid amount greater than ₹0, up to two decimal places.'));
    const txnId = newClientTxnId().replace(/-/gu, '');
    const transcript = extraction?.transcript.trim() || undefined;
    const merchantCustomerId = customer?.id ?? candidate!.merchantCustomerId;
    const customerDisplayName = customer?.displayName ?? candidate!.displayName;
    const localCustomerId = customer && 'offlineLocalId' in customer
      ? String(customer.offlineLocalId)
      : undefined;
    if (!ownerUserId) return setVoiceError(t('Sign in before saving this entry.'));
    void runWrite(async () => {
      await offlineSqliteStore.enqueueLedger({
        ownerUserId,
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
      setLoadError(t('Enter a repayment amount greater than ₹0, up to two decimal places.'));
      return;
    }
    const txnId = newClientTxnId().replace(/-/gu, '');
    const localCustomerId = 'offlineLocalId' in selectedCustomer
      ? String(selectedCustomer.offlineLocalId)
      : undefined;
    if (!ownerUserId) return setLoadError(t('Sign in before saving this entry.'));
    void runWrite(async () => {
      await offlineSqliteStore.enqueueLedger({
        ownerUserId,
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
      setLoadError(t('Enter a valid Indian mobile number, for example 9876543210.'));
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
    if (!ownerUserId) return setLoadError(t('Sign in before saving this customer.'));
    void runWrite(async () => {
      await offlineSqliteStore.enqueueCustomer(
        ownerUserId,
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
      void refreshDetail(customer).then((result) => {
        if (result) {
          setDetail(result);
          setSelectedCustomer(result.khata);
        }
      });
    }
  }

  async function searchCustomersOnServer() {
    const query = search.trim();
    if (!query) {
      await refreshDashboard();
      return;
    }
    const response = await api<{ items: MerchantCustomer[]; nextCursor: string | null }>(`/v1/merchants/me/customers?limit=100&search=${encodeURIComponent(query)}`);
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


  if (loading && !summary) {
    return <View style={s.center}><ActivityIndicator color={colors.blue} /><Text style={s.loadingText}>{t('Loading your shop…')}</Text></View>;
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Header
        title={summary?.merchant.shopName ?? t('My shop')}
        subtitle={summary?.merchant.city}
        actions={[{ icon: 'refresh', label: t('Refresh'), onPress: () => { void refreshDashboard(); } }]}
      />
      {soundboxMessage ? (
        <View style={s.soundbox} accessibilityLiveRegion="polite">
          <Icon name="volume" size={18} color={colors.success} />
          <Text style={s.soundboxText}>{soundboxMessage}</Text>
          <Pressable onPress={() => setSoundboxMessage(null)} accessibilityLabel={t('Dismiss')} hitSlop={10}><Icon name="close" size={18} color={colors.muted} /></Pressable>
        </View>
      ) : null}
      {loadError ? <Notice message={loadError} onClose={() => setLoadError(null)} /> : null}
      {queueError ? <View style={s.notice}><Text style={s.noticeText}>{queueError}</Text></View> : null}
      {networkConnected === false || queueBusy ? (
        <View style={[s.syncBar, networkConnected === false && s.syncBarOffline]} accessibilityLiveRegion="polite">
          <Icon name={networkConnected === false ? 'offline' : 'sync'} size={15} color={networkConnected === false ? colors.warning : colors.blue} />
          <Text style={[s.syncText, networkConnected === false && { color: colors.warning }]}>
            {networkConnected === false ? t('Offline. New entries are saved on this phone.') : t('Syncing saved entries…')}
          </Text>
        </View>
      ) : null}
      {offlineOperations.length ? (
        <View style={s.queuePanel}>
          <Text style={s.queueTitle}>{t('Saved on this phone ({count}), not yet in the balance', { count: offlineOperations.length })}</Text>
          {offlineOperations.map((operation) => (
            <View key={operation.id} style={s.queueRow}>
              <Text style={s.queueText}>
                {t(operation.kind === 'CUSTOMER' ? 'New khata' : operation.kind === 'REPAYMENT' ? 'Repayment' : 'Udhaar')} · {operation.customerName}
                {' · '}{operation.state === SyncState.PENDING ? t('Waiting to sync') : t(operation.state === SyncState.FAILED ? 'Failed' : operation.state === SyncState.CONFLICTED ? 'Needs attention' : 'Synced')}
                {operation.errorMessage ? ` · ${operation.errorMessage}` : ''}
              </Text>
              {(operation.state === SyncState.FAILED || operation.state === SyncState.CONFLICTED) &&
              operation.errorCode !== 'DRAFT_DISCARDED' ? (
                <Pressable onPress={() => { void retryQueued(operation); }} accessibilityRole="button">
                  <Text style={s.linkText}>{t('Retry')}</Text>
                </Pressable>
              ) : null}
              {operation.errorCode === 'DRAFT_DISCARDED' ? (
                <Text style={s.queueText}>{t('Start a new entry after correcting it')}</Text>
              ) : null}
            </View>
          ))}
          {offlineOperations.some((operation) => operation.state === SyncState.PENDING) ? (
            <Pressable onPress={() => { void syncQueue(); }} accessibilityRole="button"><Text style={s.linkText}>{t('Sync now')}</Text></Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={s.content}>
        {tab === 'Speak' && scanOpen ? (
          <KhataScanView
            language={language}
            customers={filteredCustomers}
            onSaveEntry={saveScannedEntry}
            onClose={() => setScanOpen(false)}
          />
        ) : null}
        {tab === 'Speak' && !scanOpen ? (
          <ScrollView contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
            <Text style={s.heading}>{t('Speak your khata')}</Text>
            <Text style={s.subtitle}>{t('Hold the button and say the name, amount and udhaar or repayment.')}</Text>
            <Text style={s.fieldLabel}>{t('Language you speak')}</Text>
            <View style={s.languageRow}>
              {LANGS.map((item) => (
                <Pill key={item.code} label={item.label} active={language === item.speech} onPress={() => setLanguage(item.speech)} />
              ))}
            </View>
            <Pressable
              onPressIn={onPressIn}
              onPressOut={onPressOut}
              disabled={voiceBusy || write.busy}
              accessibilityRole="button"
              accessibilityLabel={recording ? t('Recording. Release to stop') : t('Hold to record a voice transaction')}
              accessibilityState={{ disabled: voiceBusy || write.busy }}
              style={[s.recordButton, recording && s.recordingButton, (voiceBusy || write.busy) && s.disabled]}
            >
              {voiceBusy ? <ActivityIndicator color={colors.white} /> : <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: recording ? 'rgba(255,255,255,0.2)' : colors.marigold, alignItems: 'center', justifyContent: 'center' }}><Icon name={recording ? 'stop' : 'mic'} size={32} color={recording ? colors.white : colors.navy} strong /></View>}
              <Text style={s.recordLabel}>{recording ? t('Recording {seconds}s of 30. Release to stop.', { seconds: Math.min(30, Math.floor(recorderState.durationMillis / 1000)) }) : voiceBusy ? t('Listening…') : t('Hold to talk')}</Text>
            </Pressable>
            <Pressable
              onPress={() => setScanOpen(true)}
              disabled={voiceBusy || write.busy}
              accessibilityRole="button"
              accessibilityLabel={t('Scan paper khata')}
              style={[s.scanButton, (voiceBusy || write.busy) && s.disabled]}
            >
              <View style={s.scanIconWrap}>
                <Icon name="camera" size={22} color={colors.blue} strong />
              </View>
              <View style={{ flex: 1 }}>
                <View style={s.scanTitleRow}>
                  <Text style={s.scanTitle}>{t('Scan paper khata')}</Text>
                  <View style={s.aiTag}>
                    <Icon name="sparkles" size={12} color={colors.blue} />
                    <Text style={s.aiTagText}>AI</Text>
                  </View>
                </View>
                <Text style={s.scanSubtitle}>{t('Snap a photo of your handwritten notebook')}</Text>
              </View>
              <Icon name="chevron" size={18} color={colors.muted} />
            </Pressable>
            {recording ? <Text style={s.helper}>{t('Recording stops automatically at 30 seconds.')}</Text> : null}
            {voiceError ? <Notice message={voiceError} onClose={() => setVoiceError(null)} /> : null}
            {voiceBusy ? <Text style={s.helper}>{t('Turning your voice into text…')}</Text> : null}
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
                <Text style={s.cardTitle}>{t('How it works')}</Text>
                <Text style={s.bodyText}>{t('Your voice becomes a suggestion. Pick the customer, check the amount and type, then confirm. Nothing is saved until you confirm.')}</Text>
                <Text style={s.caption}>{t('If the microphone or voice service is unavailable, you can enter everything by hand.')}</Text>
              </View>
            ) : null}
          </ScrollView>
        ) : null}

        {tab === 'Khata' ? (
          <ScrollView contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
            <Text style={s.heading}>{selectedCustomer ? selectedCustomer.displayName : t('Customers')}</Text>
            {selectedCustomer ? (
              <>
                <Pressable onPress={() => { setSelectedCustomer(null); setDetail(null); setLoadError(null); }} style={s.backButton}><Text style={s.linkText}>‹ {t('All customers')}</Text></Pressable>
                {!detail ? <ActivityIndicator color={colors.blue} /> : (
                  <>
                    <View style={s.balanceCard}>
                      <Text style={[s.caption, { color: '#C7D6EA', fontSize: 14 }]}>{t('Balance due')}</Text>
                      <Text style={s.balanceAmount}>{formatRupees(detail.khata.outstandingPaise)}</Text>
                      <Text style={[s.caption, { color: '#C7D6EA', fontSize: 14 }]}>{detail.khata.customerPhone}</Text>
                    </View>
                    <View style={s.card}>
                      <Text style={s.cardTitle}>{t('Record a repayment')}</Text>
                      <TextInput value={repaymentText} onChangeText={setRepaymentText} returnKeyType="done" onSubmitEditing={recordDetailRepayment} keyboardType="decimal-pad" placeholder={t('Amount in ₹')} style={s.input} accessibilityLabel={t('Repayment amount in rupees')} />
                      <ActionButton label={write.busy ? t('Saving…') : t('Record repayment')} busy={write.busy} onPress={recordDetailRepayment} />
                      {write.error ? <RetryNotice message={write.error} retry={write.retry} /> : null}
                    </View>
                    <Text style={s.sectionTitle}>{t('History')}</Text>
                    {detail.entries.length ? detail.entries.map((entry) => <EntryRow key={entry.id} entry={entry} />) : <EmptyState title={t('No entries yet')} />}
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
                  placeholder={t('Search name or phone')}
                  style={s.input}
                  accessibilityLabel={t('Search customers')}
                />
                <ActionButton tone={showCreateCustomer ? 'secondary' : 'primary'} label={showCreateCustomer ? t('Cancel') : t('Add customer')} onPress={() => { setShowCreateCustomer((value) => !value); setLoadError(null); setNewCustomerName(''); setNewCustomerDisplayName(''); setNewCustomerPhone(''); }} />
                {showCreateCustomer ? (
                  <View style={s.card}>
                    <Text style={s.cardTitle}>{t('New customer')}</Text>
                    <TextInput value={newCustomerName} onChangeText={setNewCustomerName} placeholder={t('Full name')} style={s.input} accessibilityLabel={t('Full name')} />
                    <TextInput value={newCustomerDisplayName} onChangeText={setNewCustomerDisplayName} placeholder={t('Name in your khata (e.g. Sunita didi)')} style={s.input} accessibilityLabel={t('Name in your khata')} />
                    <TextInput value={newCustomerPhone} onChangeText={setNewCustomerPhone} returnKeyType="done" onSubmitEditing={createCustomer} placeholder="+91 98765 43210" keyboardType="phone-pad" style={s.input} accessibilityLabel={t('Mobile number')} />
                    <ActionButton label={write.busy ? t('Saving…') : t('Create khata')} busy={write.busy} onPress={createCustomer} />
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
                      <Icon name="chevron" size={16} color={colors.muted} />
                    </View>
                  </Pressable>
                )) : <EmptyState title={search ? t('No matching customers') : t('No customers yet')} />}
                {customerCursor ? <ActionButton tone="secondary" label={customersLoading ? t('Loading…') : t('Load more customers')} busy={customersLoading} onPress={() => { void loadMoreCustomers(); }} /> : null}
              </>
            )}
          </ScrollView>
        ) : null}

        {tab === 'Credit' ? (
          <CreditTab />
        ) : null}

        {tab === 'Profile' ? (
          <ScrollView contentContainerStyle={s.scrollContent}>
            <Text style={s.heading}>{t('Profile')}</Text>
            <View style={s.card}>
              <Text style={s.fieldLabel}>{t('Shop')}</Text>
              <Text style={s.bodyText}>{summary?.merchant.shopName ?? '—'}</Text>
              <Text style={s.fieldLabel}>{t('City')}</Text>
              <Text style={s.bodyText}>{summary?.merchant.city ?? '—'}</Text>
              <Text style={s.fieldLabel}>{t('Owner')}</Text>
              <Text style={s.bodyText}>{auth.status === 'signedIn' ? auth.session.user.name : '—'}</Text>
            </View>
            <View style={s.card}>
              <Text style={s.cardTitle}>{t('App language')}</Text>
              <View style={s.languageRow}>
                {LANGS.map((item) => <Pill key={item.code} label={item.label} active={lang === item.code} onPress={() => setLang(item.code)} />)}
              </View>
              <Text style={s.caption}>{t('Also used for voice and spoken confirmations. You can change the voice language on the Speak tab.')}</Text>
            </View>
            <ActionButton tone="secondary" label={t('Log out')} onPress={() => { void auth.signOut(); }} />
          </ScrollView>
        ) : null}
      </View>
      <TabBar
        active={tab}
        onChange={(item) => { setTab(item); setLoadError(null); }}
        tabs={[
          { id: 'Speak', label: t('Speak'), icon: 'mic' },
          { id: 'Khata', label: t('Khata'), icon: 'book' },
          { id: 'Credit', label: t('Credit'), icon: 'trend' },
          { id: 'Profile', label: t('Profile'), icon: 'user' },
        ]}
      />
    </KeyboardAvoidingView>
  );
}

function SummaryCards({ summary }: { summary: MerchantSummary | null }) {
  const { t } = useI18n();
  return (
    <View style={s.summaryRow}>
      <Metric label={t('To collect')} value={summary ? formatRupees(summary.totals.outstandingPaise) : '—'} wide />
      <Metric label={t('Customers')} value={String(summary?.totals.customerCount ?? '—')} />
    </View>
  );
}

function Metric({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return <View style={[s.metric, wide && { flex: 1.6 }]}><Text style={s.metricValue}>{value}</Text><Text style={s.metricLabel}>{label}</Text></View>;
}

function Pill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.pill, active && s.pillActive]} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <Text style={[s.pillText, active && s.pillTextActive]}>{label}</Text>
    </Pressable>
  );
}

function ActionButton({ label, onPress, busy = false, tone = 'primary' }: { label: string; onPress: () => void; busy?: boolean; tone?: 'primary' | 'secondary' }) {
  const secondary = tone === 'secondary';
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} style={[s.actionButton, secondary && s.actionButtonSecondary, busy && s.disabled]}>
      {busy ? <ActivityIndicator color={secondary ? colors.blue : colors.white} /> : <Text style={[s.actionButtonText, secondary && { color: colors.blue }]}>{label}</Text>}
    </Pressable>
  );
}

function Notice({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <View style={s.notice} accessibilityLiveRegion="polite">
      <Text style={s.noticeText}>{message}</Text>
      <Pressable onPress={onClose} accessibilityLabel="Dismiss message" hitSlop={10}><Icon name="close" size={18} color={colors.danger} /></Pressable>
    </View>
  );
}

function RetryNotice({ message, retry }: { message: string; retry?: () => void }) {
  const { t } = useI18n();
  return (
    <View style={s.retryBox}>
      <Text style={s.noticeText}>{message}</Text>
      {retry ? <Pressable onPress={retry} accessibilityRole="button" style={s.retryButton}><Text style={s.linkText}>{t('Retry')}</Text></Pressable> : null}
    </View>
  );
}

function EmptyState({ title }: { title: string }) {
  return <View style={s.empty}><Text style={s.emptyText}>{title}</Text></View>;
}

function EntryRow({ entry }: { entry: LedgerEntry }) {
  const { t } = useI18n();
  const label = t(entry.type === LedgerEntryType.REPAYMENT ? 'Repayment' : entry.type === LedgerEntryType.UDHAAR ? 'Udhaar' : 'Correction');
  const status = t(entry.status === 'PENDING_CONFIRMATION'
    ? 'Waiting for confirmation'
    : entry.status === 'REVERSED'
      ? 'Reversed'
      : entry.status === 'DISCARDED'
        ? 'Discarded'
        : entry.customerAck === 'DISPUTED'
          ? 'Disputed by customer'
          : entry.customerAck === 'ACKNOWLEDGED'
            ? 'Confirmed by customer'
            : 'Saved');
  const credit = entry.type === LedgerEntryType.REPAYMENT;
  return (
    <View style={s.entryRow}>
      <View style={{ flex: 1 }}>
        <Text style={s.customerName}>{label}</Text>
        <Text style={s.caption}>{formatDate(entry.createdAt)} · {status}</Text>
      </View>
      <Text style={[s.customerBalance, credit && { color: colors.success }]}>{credit ? '−' : '+'}{formatRupees(entry.amountPaise)}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.surface },
  loadingText: { color: colors.muted, marginTop: 12, textAlign: 'center', fontSize: 15 },
  syncBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.blueSoft, paddingHorizontal: 16, paddingVertical: 9 },
  syncBarOffline: { backgroundColor: colors.warningSoft },
  syncText: { color: colors.blueDark, fontSize: 13, fontWeight: '600' },
  queuePanel: { backgroundColor: colors.warningSoft, borderBottomColor: colors.line, borderBottomWidth: 1, paddingHorizontal: 16, paddingVertical: 10, gap: 6, maxHeight: 160 },
  queueTitle: { color: colors.warning, fontSize: 13, fontWeight: '700' },
  queueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  queueText: { color: colors.ink, fontSize: 13, flex: 1 },
  content: { flex: 1 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 36 },
  heading: { color: colors.navy, fontSize: 26, fontWeight: '800', letterSpacing: -0.6 },
  subtitle: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  languageRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  recordButton: { minHeight: 168, borderRadius: 24, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center', padding: 18, gap: 12, borderBottomWidth: 4, borderBottomColor: colors.marigold },
  recordingButton: { backgroundColor: colors.danger, borderBottomColor: colors.danger },
  recordLabel: { color: colors.white, fontWeight: '700', fontSize: 17, textAlign: 'center' },
  scanButton: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1.5, borderRadius: 18, padding: 14, ...shadow },
  scanIconWrap: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' },
  scanTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  scanTitle: { color: colors.navy, fontWeight: '800', fontSize: 16 },
  scanSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
  aiTag: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.blueSoft, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  aiTagText: { color: colors.blue, fontSize: 11, fontWeight: '800' },
  helper: { color: colors.muted, fontSize: 14, textAlign: 'center' },
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 18, padding: 18, gap: 12, ...shadow },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 18, letterSpacing: -0.2 },
  caption: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  fieldLabel: { color: colors.muted, fontWeight: '600', fontSize: 14, marginTop: 2 },
  input: { minHeight: 54, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 16, color: colors.ink, fontSize: 16, fontWeight: '600' },
  pill: { borderRadius: 22, borderColor: colors.line, borderWidth: 1.5, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  pillTextActive: { color: colors.white },
  actionButton: { minHeight: 54, borderRadius: 14, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12 },
  actionButtonSecondary: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.line },
  actionButtonText: { color: colors.white, fontWeight: '700', fontSize: 16, textAlign: 'center' },
  disabled: { opacity: 0.55 },
  bodyText: { color: colors.ink, fontSize: 16, lineHeight: 24, fontWeight: '500' },
  summaryRow: { flexDirection: 'row', gap: 10 },
  metric: { flex: 1, borderRadius: 18, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 16, paddingVertical: 14, ...shadow },
  metricValue: { color: colors.navy, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  metricLabel: { color: colors.muted, fontSize: 13, marginTop: 2, fontWeight: '600' },
  customerRow: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', gap: 12, ...shadow },
  customerName: { color: colors.ink, fontWeight: '700', fontSize: 16 },
  customerBalance: { color: colors.navy, fontWeight: '800', fontSize: 16 },
  rightAlign: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  empty: { padding: 28, alignItems: 'center', borderRadius: 16, borderColor: colors.line, borderWidth: 1.5, borderStyle: 'dashed' },
  emptyText: { color: colors.muted, textAlign: 'center', fontSize: 15 },
  balanceCard: { backgroundColor: colors.navy, borderRadius: 22, padding: 22, gap: 6, borderBottomWidth: 4, borderBottomColor: colors.marigold },
  balanceAmount: { color: colors.white, fontSize: 38, fontWeight: '800', letterSpacing: -1 },
  sectionTitle: { color: colors.navy, fontWeight: '800', fontSize: 18, marginTop: 8 },
  entryRow: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  backButton: { alignSelf: 'flex-start', paddingVertical: 4 },
  linkText: { color: colors.blue, fontWeight: '700', fontSize: 15 },
  soundbox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.successSoft, paddingHorizontal: 16, paddingVertical: 11 },
  soundboxText: { flex: 1, color: colors.success, fontWeight: '700', fontSize: 14 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: colors.dangerSoft, paddingHorizontal: 16, paddingVertical: 11 },
  noticeText: { color: colors.danger, flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  retryBox: { borderRadius: 12, backgroundColor: colors.dangerSoft, padding: 12, gap: 6 },
  retryButton: { alignSelf: 'flex-start', paddingVertical: 4 },
});
