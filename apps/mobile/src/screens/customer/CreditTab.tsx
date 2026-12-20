import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../../ui/Text';
import { useI18n } from '../../i18n';
import * as Speech from 'expo-speech';
import {
  ConsentScope, type ConsentRecord, type CreditOffer, type LenderAssessment, type MyInvitationData, type PostpaidAccount, type User,
} from '@udaan/shared';
import { customerApi } from '../../api/customer';
import { currentToken, newClientTxnId } from '../../api/client';
import { colors } from '../../ui/theme';
import { formatRupees } from '../merchant/format';
import { AGENT_LANGUAGES, AGENT_TOPICS, agentAnswer, agentQuestion, kfsScript, type AgentLanguage, type AgentTopic } from './agentScript';
import { ConsentForm, REQUIRED_SCOPES } from './ConsentForm';
import { bindSession, submitWithRetry } from './submit';
import { Icon } from '../../ui/Icon';
import { Button, Card, Notice, Row, ui } from './ui';

// Invitation → agent → consent (OTP) → simulated KYC → lender result → KFS → acceptance → active.
// Copy names the stage it shows: the invitation is never an approval (ARCHITECTURE §4).

type Step =
  | { name: 'loading' }
  | { name: 'error'; message: string }
  | { name: 'invite'; items: MyInvitationData }
  | { name: 'agent' }
  | { name: 'consent' }
  | { name: 'kyc'; consent: ConsentRecord }
  | { name: 'result'; consent: ConsentRecord; assessment: LenderAssessment }
  | { name: 'kfs'; offer: CreditOffer }
  | { name: 'active'; account: PostpaidAccount };

const SHORTLISTED = new Set(['STRONG', 'GOOD']);
const maskPhone = (phone: string) => `${phone.slice(0, 3)} ••••• ${phone.slice(-5)}`;

export function CreditTab({ user, onOpenWallet }: { user: User; onOpenWallet: () => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>({ name: 'loading' });
  const { lang } = useI18n();
  const [language, setLanguage] = useState<AgentLanguage>(lang);
  useEffect(() => setLanguage(lang), [lang]);

  const refresh = useCallback(async () => {
    setStep({ name: 'loading' });
    const account = await customerApi.account();
    if (account.ok) return setStep({ name: 'active', account: account.data });
    if (account.error.code !== 'NOT_FOUND') return setStep({ name: 'error', message: account.error.message });
    const offers = await customerApi.offers();
    const open = offers.ok ? offers.data.find((o) => o.status === 'OFFERED') : undefined;
    if (open) return setStep({ name: 'kfs', offer: open });
    const invitation = await customerApi.invitation();
    setStep(invitation.ok ? { name: 'invite', items: invitation.data } : { name: 'error', message: invitation.error.message });
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => () => { Speech.stop(); }, []);

  /** Back to the lender check with the active consent, or to the consent step if there is none. */
  const restartCheck = async () => {
    const consents = await customerApi.consents();
    const active = consents.ok ? consents.data.find((c) => c.status === 'GRANTED') : undefined;
    setStep(active ? { name: 'kyc', consent: active } : { name: 'consent' });
  };

  switch (step.name) {
    case 'loading':
      return <View style={{ padding: 24 }}><ActivityIndicator color={colors.blue} /></View>;
    case 'error':
      return <Wrap><Notice text={step.message} /><Button label={t('Try again')} onPress={refresh} /></Wrap>;
    case 'invite':
      return <Invitation items={step.items} onLearn={() => setStep({ name: 'agent' })} onContinue={() => setStep({ name: 'consent' })} />;
    case 'agent':
      return <Agent language={language} onLanguage={setLanguage} onContinue={() => setStep({ name: 'consent' })} />;
    case 'consent':
      return <ConsentStep user={user} onGranted={(consent) => setStep({ name: 'kyc', consent })} />;
    case 'kyc':
      return (
        <KycStep
          user={user}
          consent={step.consent}
          onResult={(assessment) => setStep({ name: 'result', consent: step.consent, assessment })}
          onConsentGone={() => setStep({ name: 'consent' })}
        />
      );
    case 'result':
      return <LenderResult assessment={step.assessment} onSeeOffer={refresh} />;
    case 'kfs':
      return (
        <KfsStep
          offer={step.offer}
          language={language}
          onLanguage={setLanguage}
          onActivated={(account) => setStep({ name: 'active', account })}
          onExpired={restartCheck}
          onReload={refresh}
        />
      );
    case 'active':
      return (
        <Wrap>
          <Card title={t('Postpaid is active')}>
            <Text style={ui.big}>{formatRupees(step.account.availablePaise)}</Text>
            <Text style={ui.body}>{t('available of {limit}', { limit: formatRupees(step.account.limitPaise) })}</Text>
            <Button label={t('Open wallet to pay')} onPress={onOpenWallet} />
          </Card>
        </Wrap>
      );
  }
}

function Wrap({ children }: { children: ReactNode }) {
  return <ScrollView contentContainerStyle={ui.screen} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}

function Invitation({ items, onLearn, onContinue }: { items: MyInvitationData; onLearn: () => void; onContinue: () => void }) {
  const { t } = useI18n();
  const best = items.find((i) => SHORTLISTED.has(i.band));
  if (!best) {
    return (
      <Wrap>
        <Card title={t('Postpaid is not open for you yet')}>
          <Text style={ui.body}>{items.length ? t('Here is what we see in your khata:') : t('No shop has added you to a khata yet.')}</Text>
          {items.flatMap((i) => i.reasons.slice(0, 3).map((r) => <Text key={`${i.merchantCustomerId}-${r.code}`} style={ui.caption}>• {i.shopName}: {r.text}</Text>))}
          <Text style={ui.caption}>{t('Keep repaying on time at your shops. We will invite you when your history is enough.')}</Text>
        </Card>
      </Wrap>
    );
  }
  return (
    <Wrap>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: colors.marigold, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="plane" size={24} color={colors.navy} strong />
          </View>
          <Text style={[ui.cardTitle, { flex: 1 }]}>{t('You are invited to try Postpaid')}</Text>
        </View>
        <Text style={ui.body}>{t('Your repayments at {shop} are why you see this invitation:', { shop: best.shopName })}</Text>
        {best.reasons.slice(0, 3).map((r) => <Text key={r.code} style={ui.body}>• {r.text}</Text>)}
        <Notice tone="info" text={t('This is an invitation, not a loan approval. A lender decides only after you agree to share your khata.')} />
        <Button label={t('Ask questions in your language')} onPress={onLearn} />
        <Button label={t('Continue')} tone="secondary" onPress={onContinue} />
      </Card>
    </Wrap>
  );
}

function LanguagePills({ language, onLanguage }: { language: AgentLanguage; onLanguage: (l: AgentLanguage) => void }) {
  return (
    <View style={ui.pills}>
      {AGENT_LANGUAGES.map((l) => (
        <Pressable key={l.code} onPress={() => onLanguage(l.code)} accessibilityRole="button" accessibilityState={{ selected: language === l.code }} style={[ui.pill, language === l.code && ui.pillActive]}>
          <Text style={[ui.pillText, language === l.code && ui.pillTextActive]}>{l.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const speechCode = (language: AgentLanguage) => AGENT_LANGUAGES.find((l) => l.code === language)!.speech;

function Agent({ language, onLanguage, onContinue }: { language: AgentLanguage; onLanguage: (l: AgentLanguage) => void; onContinue: () => void }) {
  const { t } = useI18n();
  const [asked, setAsked] = useState<AgentTopic[]>([]);
  const ask = (topic: AgentTopic) => {
    setAsked((list) => [...list.filter((t) => t !== topic), topic]);
    Speech.stop();
    Speech.speak(agentAnswer(language, topic), { language: speechCode(language) });
  };
  return (
    <Wrap>
      <Card title={t('Udaan assistant')}>
        <Text style={ui.caption}>{t('Answers are read aloud. Choose a language and tap a question. Terms here are examples; the Key Fact Statement shows your actual terms.')}</Text>
        <LanguagePills language={language} onLanguage={(l) => { Speech.stop(); onLanguage(l); }} />
        <View style={ui.pills}>
          {AGENT_TOPICS.map((t) => (
            <Pressable key={t} onPress={() => ask(t)} accessibilityRole="button" style={ui.pill}>
              <Text style={ui.pillText}>{agentQuestion(language, t)}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
      {asked.map((t) => (
        <View key={t} style={{ gap: 6 }}>
          <Text style={[ui.label, { alignSelf: 'flex-end', backgroundColor: '#EEF5FB', padding: 10, borderRadius: 12 }]}>{agentQuestion(language, t)}</Text>
          <Text style={[ui.body, { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, padding: 12, borderRadius: 12 }]}>{agentAnswer(language, t)}</Text>
        </View>
      ))}
      <Button label={t('Continue')} onPress={() => { Speech.stop(); onContinue(); }} />
    </Wrap>
  );
}

function ConsentStep({ user, onGranted }: { user: User; onGranted: (c: ConsentRecord) => void }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<ConsentScope[]>([...REQUIRED_SCOPES]);
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newClientTxnId());
  const startedAt = useRef<number | null>(null);

  const sendOtp = async () => {
    setBusy(true);
    setError(null);
    const res = await customerApi.requestOtp(user.phone);
    setBusy(false);
    if (res.ok) {
      setOtp('');
      setOtpSentTo(maskPhone(user.phone));
    } else {
      setError(res.error.message);
    }
  };

  /** After an uncertain submit: did a consent with exactly these scopes get saved since we started? */
  const reconcile = async (): Promise<ConsentRecord | undefined> => {
    const res = await customerApi.consents();
    if (!res.ok || startedAt.current === null) return undefined;
    const since = startedAt.current - 60_000; // allow for clock skew between phone and server
    return res.data.find((c) => c.status === 'GRANTED' && new Date(c.grantedAt).getTime() >= since &&
      c.scope.length === selected.length && selected.every((s) => c.scope.includes(s)));
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    startedAt.current ??= Date.now();
    const session = bindSession(currentToken);
    const outcome = await submitWithRetry(() => customerApi.grantConsent(selected, otp, key.current, session.token), { isCurrent: session.isCurrent });
    setBusy(false);
    if (outcome.kind === 'ok') return onGranted(outcome.data);
    if (outcome.kind === 'uncertain') {
      const saved = await reconcile();
      if (saved) return onGranted(saved);
      setLocked(true); // resend exactly this request; scopes and OTP can't change until we know
      return setError(t('Could not confirm yet. Tap again: your consent will not be saved twice.'));
    }
    const saved = await reconcile();
    if (saved) return onGranted(saved); // the first send had committed; a resend can be refused (e.g. OTP used)
    // A definite rejection: a corrected OTP or new scopes are a new attempt.
    key.current = newClientTxnId();
    startedAt.current = null;
    setLocked(false);
    setError(outcome.message);
  };
  return (
    <Wrap>
      <ConsentForm
        selected={selected}
        onToggle={(s) => setSelected((list) => (list.includes(s) ? list.filter((x) => x !== s) : [...list, s]))}
        otpSentTo={otpSentTo}
        otp={otp}
        onOtpChange={setOtp}
        onSendOtp={sendOtp}
        onResendOtp={sendOtp}
        onSubmit={submit}
        locked={locked}
        busy={busy}
        error={error}
      />
    </Wrap>
  );
}

function KycStep({ user, consent, onResult, onConsentGone }: {
  user: User; consent: ConsentRecord; onResult: (a: LenderAssessment) => void; onConsentGone: () => void;
}) {
  const { t } = useI18n();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newClientTxnId());

  const run = async () => {
    setBusy(true);
    setError(null);
    const session = bindSession(currentToken);
    const outcome = await submitWithRetry(() => customerApi.assess(consent.id, key.current, session.token), { isCurrent: session.isCurrent });
    setBusy(false);
    if (outcome.kind === 'ok') return onResult(outcome.data);
    if (outcome.kind === 'rejected' && (outcome.code === 'CONSENT_REQUIRED' || outcome.code === 'NOT_FOUND')) return onConsentGone();
    if (outcome.kind === 'rejected') key.current = newClientTxnId();
    setError(outcome.kind === 'uncertain' ? t('Could not reach the lender check. Tap again.') : outcome.message);
  };
  return (
    <Wrap>
      <Card title={t("Confirm it's you")}>
        <Row label={t('Name')} value={user.name} />
        <Row label={t('Mobile')} value={maskPhone(user.phone)} />
        <Notice tone="info" text={t('KYC is simulated in this demo. A real lender verifies your identity here before any limit.')} />
        <Pressable onPress={() => setConfirmed((c) => !c)} accessibilityRole="checkbox" accessibilityState={{ checked: confirmed }}>
          <Text style={ui.label}>{confirmed ? '☑' : '☐'} {t('These details are mine')}</Text>
        </Pressable>
        {error ? <Notice text={error} /> : null}
        <Button label={busy ? t('Checking with the lender…') : t('Check my limit')} onPress={run} disabled={!confirmed || busy} />
      </Card>
    </Wrap>
  );
}

function LenderResult({ assessment, onSeeOffer }: { assessment: LenderAssessment; onSeeOffer: () => void }) {
  const { t } = useI18n();
  const offered = assessment.decision === 'APPROVED';
  const title = offered
    ? t('Lender offer: {limit} Postpaid limit', { limit: formatRupees(assessment.limitPaise) })
    : assessment.decision === 'REFER' ? t('The lender needs more history') : t('Postpaid is not available right now');
  return (
    <Wrap>
      <Card title={title}>
        {/* reasons[0] is the 'simulated lender' header; the caption below says it */}
        {assessment.reasons.slice(1).map((r) => <Text key={r} style={ui.body}>• {r}</Text>)}
        <Text style={ui.caption}>{t('Simulated lender. No real lender was contacted.')}</Text>
        {offered ? <Button label={t('Read the Key Fact Statement')} onPress={onSeeOffer} /> : null}
      </Card>
    </Wrap>
  );
}

function KfsStep({ offer, language, onLanguage, onActivated, onExpired, onReload }: {
  offer: CreditOffer; language: AgentLanguage; onLanguage: (l: AgentLanguage) => void;
  onActivated: (a: PostpaidAccount) => void; onExpired: () => void; onReload: () => void;
}) {
  const { t } = useI18n();
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(() => new Date(offer.expiresAt).getTime() <= Date.now());
  const key = useRef(newClientTxnId());
  const { kfs } = offer;

  // The offer can expire while the customer is reading.
  useEffect(() => {
    const ms = new Date(offer.expiresAt).getTime() - Date.now();
    if (ms <= 0) return;
    const timer = setTimeout(() => setExpired(true), Math.min(ms, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [offer.expiresAt]);

  const accept = async () => {
    setBusy(true);
    setError(null);
    Speech.stop();
    const session = bindSession(currentToken);
    const outcome = await submitWithRetry(() => customerApi.accept(offer.id, kfs.version, key.current, session.token), { isCurrent: session.isCurrent });
    setBusy(false);
    if (outcome.kind === 'ok') return onActivated(outcome.data.account);
    if (outcome.kind === 'uncertain') return setError(t('Could not confirm. Tap Accept again: you will not get two accounts.'));
    key.current = newClientTxnId();
    if (outcome.code === 'OFFER_EXPIRED') return setExpired(true);
    if (outcome.code === 'CONFLICT' || outcome.code === 'INVALID_STATE_TRANSITION') return onReload();
    setError(outcome.message);
  };

  return (
    <Wrap>
      <Card title={t('Key Fact Statement')}>
        <Row label={t('Credit limit')} value={formatRupees(kfs.limitPaise)} />
        <Row label={t('Interest-free days')} value={String(kfs.interestFreeDays)} />
        <Row label={t('Annual rate')} value={`${kfs.annualRatePct}%`} />
        <Row label={t('Late fee')} value={formatRupees(kfs.lateFeePaise)} />
        <Row label={t('Processing fee')} value={formatRupees(kfs.processingFeePaise)} />
        <Row label={t('Lender')} value={kfs.lender} />
        <Row label={t('Complaints')} value={kfs.grievanceContact} />
        <Text style={ui.caption}>{t('Version')} {kfs.version} · {t('valid until')} {new Date(offer.expiresAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</Text>
        <LanguagePills language={language} onLanguage={onLanguage} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Button label={t('Read aloud')} tone="secondary" onPress={() => { Speech.stop(); Speech.speak(kfsScript(kfs, language), { language: speechCode(language) }); }} /></View>
          <View style={{ flex: 1 }}><Button label={t('Stop')} tone="secondary" onPress={() => Speech.stop()} /></View>
        </View>
      </Card>
      {expired ? (
        <Card title={t('This offer has expired')}>
          <Text style={ui.body}>{t('Offers are valid for 7 days. Run the check again for a fresh offer.')}</Text>
          <Button label={t('Check again')} onPress={onExpired} />
        </Card>
      ) : (
        <Card>
          <Pressable onPress={() => setRead((r) => !r)} accessibilityRole="checkbox" accessibilityState={{ checked: read }}>
            <Text style={ui.label}>{read ? '☑' : '☐'} {t('I have read and understood these terms')}</Text>
          </Pressable>
          {error ? <Notice text={error} /> : null}
          <Button label={busy ? t('Activating…') : t('Accept and activate Postpaid')} onPress={accept} disabled={!read || busy} />
        </Card>
      )}
    </Wrap>
  );
}
