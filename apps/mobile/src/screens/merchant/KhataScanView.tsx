import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  LedgerEntryType,
  MAX_IMAGE_BASE64_CHARS,
  type KhataScanItem,
  type KhataScanResult,
  type MerchantCustomer,
} from '@udaan/shared';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { Icon } from '../../ui/Icon';
import { Text, TextInput } from '../../ui/Text';
import { colors, shadow } from '../../ui/theme';
import { parseRupeesToPaise } from './format';

export type ScannedDraftSave = {
  merchantCustomerId: string;
  customerDisplayName: string;
  localCustomerId?: string;
  amountPaise: number;
  type: typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT;
  transcript: string;
};

type CustomerOption = MerchantCustomer & { offlineLocalId?: string };

type DraftRow = {
  id: string;
  item: KhataScanItem;
  customerId: string;
  amountText: string;
  entryType: typeof LedgerEntryType.UDHAAR | typeof LedgerEntryType.REPAYMENT;
  saved: boolean;
  saving: boolean;
  error: string | null;
};

type Props = {
  language: 'hi-IN' | 'kn-IN' | 'en-IN';
  customers: CustomerOption[];
  onSaveEntry: (draft: ScannedDraftSave) => Promise<string | null>;
  onClose: () => void;
};

type CapturedPhoto = { base64: string; mimeType: 'image/jpeg' };

const SCAN_TIMEOUT_MS = 35_000;

export function KhataScanView({ language, customers, onSaveEntry, onClose }: Props) {
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastPhoto, setLastPhoto] = useState<CapturedPhoto | null>(null);
  const [result, setResult] = useState<KhataScanResult | null>(null);
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [savingAll, setSavingAll] = useState(false);

  async function runScan(photo: CapturedPhoto) {
    setScanning(true);
    setScanError(null);
    const response = await api<KhataScanResult>('/v1/scan/khata', {
      method: 'POST',
      body: {
        imageBase64: photo.base64,
        mimeType: photo.mimeType,
        languageHint: language,
      },
      timeoutMs: SCAN_TIMEOUT_MS,
    });
    setScanning(false);
    if (!response.ok) {
      setScanError(response.error.message);
      return;
    }
    setResult(response.data);
    setDrafts(response.data.entries.map((item, idx) => toDraftRow(item, idx, customers)));
  }

  async function captureAndScan() {
    if (!cameraRef.current || capturing || scanning) return;
    setCapturing(true);
    setScanError(null);
    try {
      const pic = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.35,
      });
      if (!pic?.base64) {
        setScanError(t('Could not capture photo. Please try again.'));
        setCapturing(false);
        return;
      }
      if (pic.base64.length > MAX_IMAGE_BASE64_CHARS) {
        setScanError(t('Photo is too large. Move slightly further from the page and try again.'));
        setCapturing(false);
        return;
      }
      const photo: CapturedPhoto = { base64: pic.base64, mimeType: 'image/jpeg' };
      setLastPhoto(photo);
      setCapturing(false);
      await runScan(photo);
    } catch {
      setCapturing(false);
      setScanError(t('Could not capture photo. Please try again.'));
    }
  }

  function updateDraft(id: string, patch: Partial<DraftRow>) {
    setDrafts((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function removeDraft(id: string) {
    setDrafts((current) => current.filter((row) => row.id !== id));
  }

  async function saveSingle(row: DraftRow): Promise<boolean> {
    if (row.saved || row.saving) return false;
    const customer = customers.find((c) => c.id === row.customerId);
    const candidate = row.item.candidates.find((c) => c.merchantCustomerId === row.customerId);
    const amountPaise = parseRupeesToPaise(row.amountText);
    if (!customer && !candidate) {
      updateDraft(row.id, { error: t('Choose a customer before confirming.') });
      return false;
    }
    if (amountPaise === null) {
      updateDraft(row.id, { error: t('Enter a valid amount greater than ₹0, up to two decimal places.') });
      return false;
    }
    updateDraft(row.id, { saving: true, error: null });
    const noteSuffix = row.item.note ? ` (${row.item.note})` : '';
    const err = await onSaveEntry({
      merchantCustomerId: customer?.id ?? candidate!.merchantCustomerId,
      customerDisplayName: customer?.displayName ?? candidate!.displayName,
      ...(customer?.offlineLocalId ? { localCustomerId: customer.offlineLocalId } : {}),
      amountPaise,
      type: row.entryType,
      transcript: `[Paper Khata] ${row.item.rawText}${noteSuffix}`.slice(0, 2000),
    });
    if (err) {
      updateDraft(row.id, { saving: false, error: err });
      return false;
    }
    updateDraft(row.id, { saving: false, saved: true, error: null });
    return true;
  }

  async function saveAllReady() {
    setSavingAll(true);
    const ready = drafts.filter((d) => !d.saved && d.customerId && parseRupeesToPaise(d.amountText) !== null);
    for (const row of ready) {
      await saveSingle(row);
    }
    setSavingAll(false);
  }

  function resetToCamera() {
    setResult(null);
    setDrafts([]);
    setScanError(null);
    setLastPhoto(null);
  }

  // Review screen (after a scan attempt or result)
  if (result || scanning || (scanError && lastPhoto)) {
    const readyCount = drafts.filter((d) => !d.saved && d.customerId && parseRupeesToPaise(d.amountText) !== null).length;
    const savedCount = drafts.filter((d) => d.saved).length;

    return (
      <ScrollView contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={s.topRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.heading}>{t('Paper khata scan')}</Text>
            <Text style={s.subtitle}>{t('Review each line before saving. Nothing is added until you confirm.')}</Text>
          </View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('Close')} hitSlop={10}>
            <Icon name="close" size={22} color={colors.navy} />
          </Pressable>
        </View>

        {scanning ? (
          <View style={s.scanningCard}>
            <ActivityIndicator size="large" color={colors.blue} />
            <Text style={s.cardTitle}>{t('Reading your paper khata with AI…')}</Text>
            <Text style={s.caption}>{t('Matching handwritten names and amounts to your customers.')}</Text>
          </View>
        ) : null}

        {scanError ? (
          <View style={s.errorCard}>
            <Text style={s.errorText}>{scanError}</Text>
            <View style={s.rowActions}>
              {lastPhoto ? (
                <Pressable onPress={() => { void runScan(lastPhoto); }} style={s.secondaryBtn} accessibilityRole="button">
                  <Text style={s.secondaryBtnText}>{t('Retry')}</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={resetToCamera} style={s.secondaryBtn} accessibilityRole="button">
                <Text style={s.secondaryBtnText}>{t('Retake photo')}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {result && !scanning ? (
          <>
            <View style={s.aiMetaBar}>
              <Icon name="sparkles" size={16} color={colors.blue} />
              <Text style={s.aiMetaText}>
                {result.cached
                  ? t('AI scan ({model}) · cached', { model: result.model })
                  : t('AI scan ({model})', { model: result.model })}
              </Text>
            </View>
            {result.warnings.map((w, idx) => (
              <View key={idx} style={s.warningCard}>
                <Text style={s.warningText}>{w}</Text>
              </View>
            ))}

            {drafts.length === 0 ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>{t('No entries found on this page')}</Text>
                <Text style={s.caption}>{t('Try better lighting or hold the camera closer to the handwritten lines.')}</Text>
                <Pressable onPress={resetToCamera} style={s.primaryBtn} accessibilityRole="button">
                  <Text style={s.primaryBtnText}>{t('Retake photo')}</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {drafts.map((row) => (
                  <DraftCard
                    key={row.id}
                    row={row}
                    customers={customers}
                    onChange={(patch) => updateDraft(row.id, patch)}
                    onSave={() => { void saveSingle(row); }}
                    onRemove={() => removeDraft(row.id)}
                  />
                ))}

                {readyCount >= 2 ? (
                  <Pressable
                    onPress={() => { void saveAllReady(); }}
                    disabled={savingAll}
                    style={[s.primaryBtn, savingAll && s.disabled]}
                    accessibilityRole="button"
                  >
                    {savingAll
                      ? <ActivityIndicator color={colors.white} />
                      : <Text style={s.primaryBtnText}>{t('Save all ready ({count})', { count: readyCount })}</Text>}
                  </Pressable>
                ) : null}

                <View style={s.rowActions}>
                  <Pressable onPress={resetToCamera} style={[s.secondaryBtn, { flex: 1 }]} accessibilityRole="button">
                    <Text style={s.secondaryBtnText}>{t('Scan another page')}</Text>
                  </Pressable>
                  <Pressable onPress={onClose} style={[s.secondaryBtn, { flex: 1 }]} accessibilityRole="button">
                    <Text style={s.secondaryBtnText}>{savedCount > 0 ? t('Done') : t('Cancel')}</Text>
                  </Pressable>
                </View>
              </>
            )}
          </>
        ) : null}
      </ScrollView>
    );
  }

  // Camera capture screen
  return (
    <ScrollView contentContainerStyle={s.scrollContent}>
      <View style={s.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.heading}>{t('Scan paper khata')}</Text>
          <Text style={s.subtitle}>{t('Take a clear photo of your handwritten khata page. AI will read each line into drafts.')}</Text>
        </View>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('Close')} hitSlop={10}>
          <Icon name="close" size={22} color={colors.navy} />
        </Pressable>
      </View>

      {scanError ? (
        <View style={s.errorCard}>
          <Text style={s.errorText}>{scanError}</Text>
        </View>
      ) : null}

      {!permission ? (
        <ActivityIndicator color={colors.blue} />
      ) : !permission.granted ? (
        <View style={s.card}>
          <Text style={s.cardTitle}>{t('Camera permission needed')}</Text>
          <Text style={s.caption}>{t('Allow camera access to snap a photo of your paper khata notebook.')}</Text>
          <Pressable onPress={() => { void requestPermission(); }} style={s.primaryBtn} accessibilityRole="button">
            <Text style={s.primaryBtnText}>{t('Allow camera')}</Text>
          </Pressable>
          <Pressable onPress={onClose} style={s.secondaryBtn} accessibilityRole="button">
            <Text style={s.secondaryBtnText}>{t('Cancel')}</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={s.cameraWrap}>
            <CameraView ref={cameraRef} style={s.camera} facing="back" />
            <View style={s.cameraOverlay} pointerEvents="none">
              <View style={s.frameGuide} />
              <Text style={s.frameHint}>{t('Fit the khata lines inside the frame')}</Text>
            </View>
          </View>
          <Pressable
            onPress={() => { void captureAndScan(); }}
            disabled={capturing}
            style={[s.captureBtn, capturing && s.disabled]}
            accessibilityRole="button"
          >
            {capturing ? (
              <ActivityIndicator color={colors.navy} />
            ) : (
              <>
                <Icon name="camera" size={22} color={colors.navy} strong />
                <Text style={s.captureBtnText}>{t('Capture & scan with AI')}</Text>
              </>
            )}
          </Pressable>
          <Pressable onPress={onClose} style={s.secondaryBtn} accessibilityRole="button">
            <Text style={s.secondaryBtnText}>{t('Cancel')}</Text>
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}

function DraftCard({
  row,
  customers,
  onChange,
  onSave,
  onRemove,
}: {
  row: DraftRow;
  customers: CustomerOption[];
  onChange: (patch: Partial<DraftRow>) => void;
  onSave: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const top = [...row.item.candidates].sort((a, b) => b.score - a.score).slice(0, 3);
  const candidateIds = new Set(top.map((c) => c.merchantCustomerId));
  const suggested = top.flatMap((c) => customers.filter((cust) => cust.id === c.merchantCustomerId));
  const others = customers.filter((c) => !candidateIds.has(c.id));
  const lowConfidence = row.item.confidence < 0.7;

  if (row.saved) {
    const custName = customers.find((c) => c.id === row.customerId)?.displayName ?? row.item.customerName ?? '';
    return (
      <View style={[s.card, s.savedCard]}>
        <View style={s.savedRow}>
          <Icon name="check" size={18} color={colors.success} strong />
          <Text style={s.savedTitle}>
            {t('Saved')} · {custName} · ₹{row.amountText} ({row.entryType === LedgerEntryType.REPAYMENT ? t('Repayment') : t('Udhaar')})
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={s.card}>
      <View style={s.draftHeader}>
        <Text style={s.rawLine} numberOfLines={2}>{row.item.rawText}</Text>
        <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={t('Remove')} hitSlop={10}>
          <Icon name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>

      <View style={s.badgeRow}>
        <View style={[s.badge, lowConfidence && s.badgeWarn]}>
          <Text style={[s.badgeText, lowConfidence && s.badgeTextWarn]}>
            {t('Confidence {pct}%', { pct: Math.round(row.item.confidence * 100) })}
          </Text>
        </View>
        {row.item.note ? (
          <View style={s.badge}>
            <Text style={s.badgeText}>{row.item.note}</Text>
          </View>
        ) : null}
      </View>

      <Text style={s.fieldLabel}>{t('Customer')}</Text>
      <View style={s.chipWrap}>
        {[...suggested, ...others].slice(0, 12).map((cust) => {
          const selected = cust.id === row.customerId;
          return (
            <Pressable
              key={cust.id}
              onPress={() => onChange({ customerId: cust.id, error: null })}
              style={[s.chip, selected && s.chipSelected]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
            >
              <Text style={[s.chipText, selected && s.chipTextSelected]}>{cust.displayName}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={s.fieldLabel}>{t('Amount (₹)')}</Text>
      <TextInput
        value={row.amountText}
        onChangeText={(value) => onChange({ amountText: value, error: null })}
        placeholder="340"
        keyboardType="decimal-pad"
        style={s.input}
      />

      <View style={s.rowActions}>
        <Pressable
          onPress={() => onChange({ entryType: LedgerEntryType.UDHAAR })}
          style={[s.pill, row.entryType === LedgerEntryType.UDHAAR && s.pillActive]}
          accessibilityRole="button"
        >
          <Text style={[s.pillText, row.entryType === LedgerEntryType.UDHAAR && s.pillTextActive]}>{t('Udhaar')}</Text>
        </Pressable>
        <Pressable
          onPress={() => onChange({ entryType: LedgerEntryType.REPAYMENT })}
          style={[s.pill, row.entryType === LedgerEntryType.REPAYMENT && s.pillActive]}
          accessibilityRole="button"
        >
          <Text style={[s.pillText, row.entryType === LedgerEntryType.REPAYMENT && s.pillTextActive]}>{t('Repayment')}</Text>
        </Pressable>
      </View>

      {row.error ? <Text style={s.errorText}>{row.error}</Text> : null}

      <Pressable
        onPress={onSave}
        disabled={row.saving}
        style={[s.primaryBtn, row.saving && s.disabled]}
        accessibilityRole="button"
      >
        {row.saving
          ? <ActivityIndicator color={colors.white} />
          : <Text style={s.primaryBtnText}>{t('Confirm transaction')}</Text>}
      </Pressable>
    </View>
  );
}

function toDraftRow(item: KhataScanItem, index: number, customers: CustomerOption[]): DraftRow {
  const topCandidate = [...item.candidates].sort((a, b) => b.score - a.score)[0];
  const autoSelected = topCandidate && topCandidate.score >= 0.85 && customers.some((c) => c.id === topCandidate.merchantCustomerId)
    ? topCandidate.merchantCustomerId
    : '';
  return {
    id: `scan-${index}-${Date.now()}`,
    item,
    customerId: autoSelected,
    amountText: item.amountPaise === null ? '' : (item.amountPaise / 100).toFixed(2).replace(/\.00$/u, ''),
    entryType: item.type === LedgerEntryType.REPAYMENT ? LedgerEntryType.REPAYMENT : LedgerEntryType.UDHAAR,
    saved: false,
    saving: false,
    error: null,
  };
}

const s = StyleSheet.create({
  scrollContent: { padding: 16, gap: 14, paddingBottom: 36 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  heading: { color: colors.navy, fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 20, marginTop: 2 },
  card: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 18, padding: 16, gap: 10, ...shadow },
  savedCard: { backgroundColor: colors.successSoft, borderColor: '#B7E6C9' },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  savedTitle: { color: colors.success, fontWeight: '700', fontSize: 14, flex: 1 },
  scanningCard: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: 18, padding: 28, alignItems: 'center', gap: 12, ...shadow },
  cardTitle: { color: colors.navy, fontWeight: '800', fontSize: 17, textAlign: 'center' },
  caption: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  cameraWrap: { height: 380, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.navyDeep, position: 'relative' },
  camera: { flex: 1 },
  cameraOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 20 },
  frameGuide: { width: '90%', height: '72%', borderWidth: 2, borderColor: colors.marigold, borderRadius: 16, borderStyle: 'dashed' },
  frameHint: { marginTop: 12, color: colors.white, backgroundColor: 'rgba(7,26,51,0.75)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, fontSize: 13, fontWeight: '600' },
  captureBtn: { minHeight: 56, borderRadius: 16, backgroundColor: colors.marigold, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 18 },
  captureBtnText: { color: colors.navy, fontWeight: '800', fontSize: 16 },
  primaryBtn: { minHeight: 50, borderRadius: 14, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primaryBtnText: { color: colors.white, fontWeight: '700', fontSize: 15 },
  secondaryBtn: { minHeight: 48, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  secondaryBtnText: { color: colors.navy, fontWeight: '700', fontSize: 14 },
  disabled: { opacity: 0.55 },
  aiMetaBar: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.blueSoft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  aiMetaText: { color: colors.blueDark, fontSize: 13, fontWeight: '700' },
  warningCard: { backgroundColor: colors.warningSoft, borderRadius: 12, padding: 12 },
  warningText: { color: colors.warning, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  errorCard: { backgroundColor: colors.dangerSoft, borderRadius: 14, padding: 14, gap: 10 },
  errorText: { color: colors.danger, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  draftHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  rawLine: { flex: 1, color: colors.navy, fontWeight: '700', fontSize: 15, lineHeight: 21 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  badge: { backgroundColor: colors.blueSoft, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
  badgeWarn: { backgroundColor: colors.warningSoft },
  badgeText: { color: colors.blueDark, fontSize: 12, fontWeight: '600' },
  badgeTextWarn: { color: colors.warning },
  fieldLabel: { color: colors.muted, fontSize: 13, fontWeight: '600', marginTop: 2 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: 16, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: colors.white },
  chipSelected: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  chipText: { color: colors.ink, fontSize: 13 },
  chipTextSelected: { color: colors.blue, fontWeight: '700' },
  input: { minHeight: 48, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, color: colors.ink, fontSize: 16, fontWeight: '600' },
  rowActions: { flexDirection: 'row', gap: 8 },
  pill: { borderRadius: 18, borderColor: colors.line, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.white },
  pillActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  pillText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  pillTextActive: { color: colors.white },
});
