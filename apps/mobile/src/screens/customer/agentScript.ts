import type { KFS } from '@udaan/shared';
import { formatRupees } from '../merchant/format';

// Scripted vernacular agent: fixed, reviewed answers (no generated text), shown and spoken with TTS.
export type AgentLanguage = 'hi' | 'kn' | 'en';
export const AGENT_LANGUAGES: Array<{ code: AgentLanguage; label: string; speech: string }> = [
  { code: 'hi', label: 'हिंदी', speech: 'hi-IN' },
  { code: 'kn', label: 'ಕನ್ನಡ', speech: 'kn-IN' },
  { code: 'en', label: 'English', speech: 'en-IN' },
];

export const AGENT_TOPICS = ['what', 'cost', 'late', 'data', 'notApproval'] as const;
export type AgentTopic = (typeof AGENT_TOPICS)[number];

/** Terms the answers quote: illustrative pilot defaults before an offer exists. The offer's KFS is binding. */
export type AgentTerms = { interestFreeDays: number; lateFeePaise: number };
export const PILOT_TERMS: AgentTerms = { interestFreeDays: 30, lateFeePaise: 5_000 };

type Script = Record<AgentTopic, { question: string; answer: (t: AgentTerms) => string }>;

const SCRIPTS: Record<AgentLanguage, Script> = {
  en: {
    what: {
      question: 'What is Postpaid?',
      answer: () => 'Postpaid lets you buy now at shops with a QR code and pay later. Your limit depends on how you have repaid your khata.',
    },
    cost: {
      question: 'Is there interest?',
      answer: (t) => `No interest for ${t.interestFreeDays} days. The Key Fact Statement shows every charge before you accept.`,
    },
    late: {
      question: 'What if I pay late?',
      answer: (t) => `The Key Fact Statement lists a late fee of ${formatRupees(t.lateFeePaise)} for paying after the due date. Paying on time keeps your limit.`,
    },
    data: {
      question: 'Who sees my khata?',
      answer: () => 'The lender sees your khata only after you agree with an OTP. You can stop sharing any time in Settings.',
    },
    notApproval: {
      question: 'Is this a loan approval?',
      answer: () => 'No. This invitation is not a loan approval. The lender decides after checking the data you agree to share.',
    },
  },
  hi: {
    what: {
      question: 'पोस्टपेड क्या है?',
      answer: () => 'पोस्टपेड से आप अभी दुकान पर QR से खरीद सकते हैं और बाद में चुका सकते हैं। आपकी सीमा इस पर निर्भर है कि आपने खाता कैसे चुकाया है।',
    },
    cost: {
      question: 'क्या ब्याज लगेगा?',
      answer: (t) => `${t.interestFreeDays} दिनों तक कोई ब्याज नहीं। स्वीकार करने से पहले मुख्य तथ्य विवरण (KFS) में हर शुल्क दिखता है।`,
    },
    late: {
      question: 'देर से चुकाने पर क्या होगा?',
      answer: (t) => `देय तारीख के बाद चुकाने पर KFS में ${formatRupees(t.lateFeePaise)} विलंब शुल्क लिखा है। समय पर चुकाने से आपकी सीमा बनी रहती है।`,
    },
    data: {
      question: 'मेरा खाता कौन देखेगा?',
      answer: () => 'OTP से आपकी सहमति के बाद ही ऋणदाता आपका खाता देख सकता है। आप सेटिंग्स में कभी भी साझा करना बंद कर सकते हैं।',
    },
    notApproval: {
      question: 'क्या यह लोन की मंज़ूरी है?',
      answer: () => 'नहीं। यह निमंत्रण लोन की मंज़ूरी नहीं है। आपकी सहमति वाले डेटा की जाँच के बाद ऋणदाता फ़ैसला करता है।',
    },
  },
  kn: {
    what: {
      question: 'ಪೋಸ್ಟ್‌ಪೇಯ್ಡ್ ಎಂದರೇನು?',
      answer: () => 'ಪೋಸ್ಟ್‌ಪೇಯ್ಡ್ ಮೂಲಕ ನೀವು ಈಗ ಅಂಗಡಿಯಲ್ಲಿ QR ಬಳಸಿ ಖರೀದಿಸಿ, ನಂತರ ಹಣ ಪಾವತಿಸಬಹುದು. ನಿಮ್ಮ ಮಿತಿ ನೀವು ಖಾತೆಯನ್ನು ಹೇಗೆ ತೀರಿಸಿದ್ದೀರಿ ಎಂಬುದರ ಮೇಲೆ ಅವಲಂಬಿತವಾಗಿದೆ.',
    },
    cost: {
      question: 'ಬಡ್ಡಿ ಇದೆಯೇ?',
      answer: (t) => `${t.interestFreeDays} ದಿನಗಳವರೆಗೆ ಯಾವುದೇ ಬಡ್ಡಿ ಇಲ್ಲ. ಒಪ್ಪುವ ಮೊದಲು ಪ್ರಮುಖ ಮಾಹಿತಿ ಪತ್ರ (KFS) ಎಲ್ಲಾ ಶುಲ್ಕಗಳನ್ನು ತೋರಿಸುತ್ತದೆ.`,
    },
    late: {
      question: 'ತಡವಾಗಿ ಪಾವತಿಸಿದರೆ ಏನಾಗುತ್ತದೆ?',
      answer: (t) => `ಕೊನೆಯ ದಿನಾಂಕದ ನಂತರ ಪಾವತಿಸಿದರೆ KFS ನಲ್ಲಿ ${formatRupees(t.lateFeePaise)} ತಡ ಶುಲ್ಕ ಇದೆ. ಸಮಯಕ್ಕೆ ಪಾವತಿಸಿದರೆ ನಿಮ್ಮ ಮಿತಿ ಉಳಿಯುತ್ತದೆ.`,
    },
    data: {
      question: 'ನನ್ನ ಖಾತೆಯನ್ನು ಯಾರು ನೋಡುತ್ತಾರೆ?',
      answer: () => 'ನೀವು OTP ಮೂಲಕ ಒಪ್ಪಿದ ನಂತರವೇ ಸಾಲದಾತರು ನಿಮ್ಮ ಖಾತೆಯನ್ನು ನೋಡಬಹುದು. ಸೆಟ್ಟಿಂಗ್ಸ್‌ನಲ್ಲಿ ಯಾವಾಗ ಬೇಕಾದರೂ ಹಂಚಿಕೆ ನಿಲ್ಲಿಸಬಹುದು.',
    },
    notApproval: {
      question: 'ಇದು ಸಾಲದ ಮಂಜೂರಾತಿಯೇ?',
      answer: () => 'ಇಲ್ಲ. ಈ ಆಹ್ವಾನ ಸಾಲದ ಮಂಜೂರಾತಿ ಅಲ್ಲ. ನೀವು ಒಪ್ಪಿದ ಮಾಹಿತಿಯನ್ನು ಪರಿಶೀಲಿಸಿದ ನಂತರ ಸಾಲದಾತರು ನಿರ್ಧರಿಸುತ್ತಾರೆ.',
    },
  },
};

export function agentQuestion(language: AgentLanguage, topic: AgentTopic): string {
  return SCRIPTS[language][topic].question;
}

export function agentAnswer(language: AgentLanguage, topic: AgentTopic, terms: AgentTerms = PILOT_TERMS): string {
  return SCRIPTS[language][topic].answer(terms);
}

/** The Key Fact Statement as one paragraph, for reading aloud. */
export function kfsScript(kfs: KFS, language: AgentLanguage): string {
  const limit = formatRupees(kfs.limitPaise);
  const late = formatRupees(kfs.lateFeePaise);
  const fee = formatRupees(kfs.processingFeePaise);
  switch (language) {
    case 'hi':
      return `आपकी सीमा ${limit} है। ${kfs.interestFreeDays} दिन ब्याज-मुक्त। सालाना दर ${kfs.annualRatePct} प्रतिशत। विलंब शुल्क ${late}। प्रोसेसिंग शुल्क ${fee}। ऋणदाता: ${kfs.lender}। शिकायत के लिए: ${kfs.grievanceContact}।`;
    case 'kn':
      return `ನಿಮ್ಮ ಮಿತಿ ${limit}. ${kfs.interestFreeDays} ದಿನ ಬಡ್ಡಿ ರಹಿತ. ವಾರ್ಷಿಕ ದರ ${kfs.annualRatePct} ಶೇಕಡಾ. ತಡ ಶುಲ್ಕ ${late}. ಪ್ರೊಸೆಸಿಂಗ್ ಶುಲ್ಕ ${fee}. ಸಾಲದಾತರು: ${kfs.lender}. ದೂರುಗಳಿಗೆ: ${kfs.grievanceContact}.`;
    default:
      return `Your limit is ${limit}. ${kfs.interestFreeDays} days interest free. Annual rate ${kfs.annualRatePct} percent. Late fee ${late}. Processing fee ${fee}. Lender: ${kfs.lender}. For complaints: ${kfs.grievanceContact}.`;
  }
}
