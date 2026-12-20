import { foldVowels, romanize } from './romanize';
import { toPaise, type VoiceExtraction, type VoiceCandidate, LedgerEntryType } from '@udaan/shared';
import type { SupportedLanguage } from './provider';

type Span = { start: number; end: number; paise: number };
type KhataName = { merchantCustomerId: string; displayName: string; customerName: string; phoneLast4?: string };

const wordValues = new Map<string, number>();
const numberWordGroups: Array<[number, string[]]> = [
  [0, ['zero', 'शून्य', 'ಸೊನ್ನೆ']],
  [1, ['one', 'ek', 'एक', 'ಒಂದು']],
  [2, ['two', 'do', 'दो', 'ಎರಡು']],
  [3, ['three', 'teen', 'तीन', 'ಮೂರು']],
  [4, ['four', 'chaar', 'चार', 'ನಾಲ್ಕು']],
  [5, ['five', 'paanch', 'पांच', 'ಐದು']],
  [6, ['six', 'chhe', 'छह', 'ಆರು']],
  [7, ['seven', 'saat', 'सात', 'ಏಳು']],
  [8, ['eight', 'aath', 'आठ', 'ಎಂಟು']],
  [9, ['nine', 'nau', 'नौ', 'ಒಂಬತ್ತು']],
  [10, ['ten', 'das', 'दस', 'ಹತ್ತು']],
  [11, ['eleven', 'gyarah', 'ग्यारह', 'ಹನ್ನೊಂದು']],
  [12, ['twelve', 'baarah', 'बारह', 'ಹನ್ನೆರಡು']],
  [13, ['thirteen', 'terah', 'तेरह', 'ಹದಿಮೂರು']],
  [14, ['fourteen', 'chaudah', 'चौदह', 'ಹದಿನಾಲ್ಕು']],
  [15, ['fifteen', 'pandrah', 'पंद्रह', 'ಹದಿನೈದು']],
  [16, ['sixteen', 'solah', 'सोलह', 'ಹದಿನಾರು']],
  [17, ['seventeen', 'satrah', 'सत्रह', 'ಹದಿನೇಳು']],
  [18, ['eighteen', 'atharah', 'अठारह', 'ಹದಿನೆಂಟು']],
  [19, ['nineteen', 'unnis', 'उन्नीस', 'ಹತ್ತೊಂಬತ್ತು']],
  [20, ['twenty', 'बीस', 'bees', 'ಇಪ್ಪತ್ತು']],
  [30, ['thirty', 'तीस', 'tees', 'ಮೂವತ್ತು']],
  [40, ['forty', 'चालीस', 'chalis', 'ನಲವತ್ತು']],
  [50, ['fifty', 'पचास', 'pachaas', 'ಐವತ್ತು']],
  [60, ['sixty', 'साठ', 'saath', 'ಅರವತ್ತು']],
  [70, ['seventy', 'सत्तर', 'sattar', 'ಎಪ್ಪತ್ತು']],
  [80, ['eighty', 'अस्सी', 'assii', 'ಎಂಭತ್ತು']],
  [90, ['ninety', 'नब्बे', 'nabbe', 'ತೊಂಬತ್ತು']],
];
for (const [value, words] of numberWordGroups) {
  for (const word of words) wordValues.set(word, value);
}

const hundredWords = new Set(['hundred', 'सौ', 'sau', 'ನೂರು']);
const connectors = new Set(['and', 'और', 'ಮತ್ತು']);
const ambiguousNumberWords = new Set(['do', 'दो']);
const amountUnits = new Set(['rupee', 'rupees', 'rs', 'rupaye', 'rupaiye', 'rupay', 'rupaya', 'rupiya', 'रुपया', 'रुपये', 'रुपए', 'ರೂಪಾಯಿ', 'ರೂಪಾಯಿಗಳು']);
const paiseUnits = new Set(['paise', 'paisa', 'पैसा', 'पैसे', 'ಪೈಸೆ']);
const honorifics = new Set([
  'didi', 'di', 'bhabhi', 'bhabi', 'chacha', 'chachi', 'mausi', 'kaka', 'akka', 'akkaa', 'bhai', 'uncle', 'aunty', 'ji', 'amma', 'anna', 'bhaiya',
  'दीदी', 'दी', 'भाभी', 'चाचा', 'चाची', 'मौसी', 'काका', 'अक्का', 'भाई', 'ಜಿ', 'ಅಕ್ಕ', 'ಅಣ್ಣ', 'ಅಣ್ಣನಿಗೆ',
]);
const stopWords = new Set([
  ...honorifics,
  ...amountUnits,
  ...paiseUnits,
  ...connectors,
  'ko', 'ne', 'ka', 'ke', 'ki', 'likho', 'add', 'entry', 'karo', 'karna', 'do', 'diya', 'diye',
  'mera', 'meri', 'मेरा', 'मेरी', 'likh', 'लिख', 'लिखो', 'de', 'दे', 'दो', 'dena', 'दीजिए',
  'wapas', 'jama', 'paid', 'pay', 'repaid', 'repayment', 'udhaar', 'udhar', 'credit', 'borrow',
  'ಗೆ', 'ಗೆಂದು', 'ಕೊಡು', 'ಕೊಟ್ಟೆ', 'ಕೊಟ್ಟರು', 'ಬರೆ', 'ಸಾಲ', 'ವಾಪಸ್', 'ಮರಳಿ', 'ಹಣ',
  'को', 'ने', 'का', 'के', 'की', 'लिखो', 'लिख', 'जोड़ो', 'करो', 'दिया', 'दिए', 'वापस',
  'जमा', 'चुकाया', 'उधार', 'उधार', 'साल', 'रखो',
]);

const repaymentPattern = /(?:\b(?:wapas|paid|pay|repaid|repayment|jama|return(?:ed)?)\b|वापस|चुकाया|जमा|ಮರಳಿ|ವಾಪಸ್|ತೀರಿಸ|ಪಾವತ)/iu;
const udhaarPattern = /(?:\b(?:udhaar|udhar|credit|borrow)\b|उधार|ಸಾಲ|ಬಾಕಿ)/iu;
const tokenPattern = /[\p{L}\p{M}\p{N}]+/gu;
const digitMap = new Map<string, string>([
  ...Array.from({ length: 10 }, (_, i) => [String.fromCharCode(0x0966 + i), String(i)] as [string, string]),
  ...Array.from({ length: 10 }, (_, i) => [String.fromCharCode(0x0ce6 + i), String(i)] as [string, string]),
]);

export interface Extractor {
  extract(transcript: string, language: SupportedLanguage | null, khatas: KhataName[]): VoiceExtraction;
}

export class LedgerVoiceExtractor implements Extractor {
  extract(transcript: string, language: SupportedLanguage | null, khatas: KhataName[]): VoiceExtraction {
    const normalizedDigits = [...transcript].map((char) => digitMap.get(char) ?? char).join('');
    const amounts = findAmountSpans(normalizedDigits);
    const type = detectType(transcript);
    const customerName = extractName(normalizedDigits, amounts);
    const candidates = customerName ? matchCandidates(customerName, khatas, normalizedDigits) : [];
    const amountPaise = amounts.length === 1 ? amounts[0]!.paise : null;
    const confidence = Math.min(
      1,
      0.2 + (amountPaise !== null ? 0.3 : 0) + (type !== null ? 0.25 : 0) + (customerName ? 0.2 : 0) +
        (candidates[0]?.score && candidates[0].score >= 0.8 ? 0.05 : 0),
    );
    return {
      transcript,
      language: language ?? detectTranscriptLanguage(transcript),
      customerName,
      candidates,
      amountPaise,
      type,
      confidence,
    };
  }
}

export function matchCandidates(name: string, khatas: KhataName[], spokenText = name): VoiceCandidate[] {
  const query = normalizeName(name);
  if (!query) return [];
  const spoken = new Set(normalizeName(spokenText, false).split(' '));
  const saidInFull = (written: string) => normalizeName(written, false).split(' ').every((token) => spoken.has(token));
  return khatas
    .map((khata) => ({
      merchantCustomerId: khata.merchantCustomerId,
      displayName: khata.displayName,
      ...(khata.phoneLast4 ? { phoneLast4: khata.phoneLast4 } : {}),
      // Only the exact name as written in the khata (honorific included) scores 1, so "Sunita didi"
      // beats "Sunita bhabhi"; a bare "Sunita" ties them and the app asks which one.
      score: saidInFull(khata.displayName) || saidInFull(khata.customerName)
        ? 1
        : Math.min(0.95, Math.max(
          nameSimilarity(query, normalizeName(khata.displayName)),
          nameSimilarity(query, normalizeName(khata.customerName)),
        )),
    }))
    .filter((candidate) => candidate.score >= 0.42)
    .sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName) || a.merchantCustomerId.localeCompare(b.merchantCustomerId))
    .slice(0, 5)
    .map((candidate) => ({ ...candidate, score: Math.round(candidate.score * 100) / 100 }));
}

function findAmountSpans(text: string): Span[] {
  const spans: Span[] = [];
  const numeric = /(?:₹\s*)?\d[\d,]*(?:\.\d{1,2})?/gu;
  for (const match of text.matchAll(numeric)) {
    const start = match.index!;
    const end = start + match[0].length;
    const raw = match[0].replace(/[₹,\s]/gu, '');
    const paise = amountToPaise(raw, text.slice(end, end + 20));
    if (paise !== null) spans.push({ start, end, paise });
  }

  const tokens = [...text.matchAll(tokenPattern)].map((match) => ({
    value: normalizeToken(match[0]),
    start: match.index!,
    end: match.index! + match[0].length,
  }));
  for (let i = 0; i < tokens.length;) {
    if (!isNumberWord(tokens[i]!.value)) {
      i += 1;
      continue;
    }
    const first = i;
    let lastNumber = i;
    let cursor = i + 1;
    while (cursor < tokens.length) {
      if (isNumberWord(tokens[cursor]!.value)) {
        lastNumber = cursor;
        cursor += 1;
      } else if (connectors.has(tokens[cursor]!.value) && cursor + 1 < tokens.length && isNumberWord(tokens[cursor + 1]!.value)) {
        cursor += 1;
      } else {
        break;
      }
    }
    const words = tokens.slice(first, lastNumber + 1).map((token) => token.value).filter((word) => !connectors.has(word));
    const rupees = parseNumberWords(words);
    const next = tokens[lastNumber + 1]?.value ?? '';
    // "likh do" / "de do" / "दे दो" mean "please write/give", not ₹2: a lone "do" counts only before rupees.
    const verbDo = words.length === 1 && ambiguousNumberWords.has(words[0]!) && !amountUnits.has(next);
    if (rupees !== null && !verbDo) {
      const start = tokens[first]!.start;
      const end = tokens[lastNumber]!.end;
      const after = tokens[lastNumber + 1];
      const amountPaise = after && paiseUnits.has(after.value) ? rupees : amountToPaise(String(rupees), '');
      if (amountPaise !== null) spans.push({ start, end, paise: amountPaise });
    }
    i = lastNumber + 1;
  }

  const unique = new Map<string, Span>();
  for (const span of spans) unique.set(`${span.start}:${span.end}`, span);
  return [...unique.values()].sort((a, b) => a.start - b.start);
}

function amountToPaise(raw: string, suffix: string): number | null {
  const nextToken = suffix.match(tokenPattern)?.[0];
  if (nextToken && paiseUnits.has(normalizeToken(nextToken))) {
    const amount = Number(raw);
    return Number.isSafeInteger(amount) && amount > 0 && amount <= 1_000_000_000 ? amount : null;
  }
  try {
    return toPaise(raw.replace(/,/gu, ''));
  } catch {
    return null;
  }
}

function parseNumberWords(words: string[]): number | null {
  if (!words.length) return null;
  let total = 0;
  let current = 0;
  for (const word of words) {
    const value = wordValues.get(word);
    if (value !== undefined) {
      current += value;
    } else if (hundredWords.has(word)) {
      current = Math.max(1, current) * 100;
    } else {
      return null;
    }
  }
  total += current;
  return total > 0 && total <= 1_000_000_000 ? total : null;
}

function isNumberWord(word: string): boolean {
  return wordValues.has(word) || hundredWords.has(word);
}

function detectType(transcript: string): typeof LedgerEntryType[keyof typeof LedgerEntryType] | null {
  if (repaymentPattern.test(transcript)) return LedgerEntryType.REPAYMENT;
  if (udhaarPattern.test(transcript)) return LedgerEntryType.UDHAAR;
  return null;
}

function extractName(text: string, spans: Span[]): string | null {
  // Spans index UTF-16 code units; replace via slice to preserve offsets for Indic text.
  let withoutAmounts = text;
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    withoutAmounts = `${withoutAmounts.slice(0, span.start)} ${withoutAmounts.slice(span.end)}`;
  }
  withoutAmounts = withoutAmounts.replace(/[₹,]/gu, ' ');
  const remaining = [...withoutAmounts.matchAll(tokenPattern)]
    .map((match) => match[0])
    .filter((token) => !stopWords.has(normalizeToken(token)));
  const name = remaining.join(' ').trim();
  return name && !/^\d+$/u.test(name) ? name : null;
}

function normalizeName(name: string, dropHonorifics = true): string {
  return foldVowels(romanize(name).toLocaleLowerCase('en-IN'))
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token && !(dropHonorifics && honorifics.has(normalizeToken(token))))
    .join(' ')
    .trim();
}

function normalizeToken(token: string): string {
  return token.toLocaleLowerCase('en-IN').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const edit = levenshteinSimilarity(a, b);
  const aTokens = new Set(a.split(/\s+/u));
  const bTokens = new Set(b.split(/\s+/u));
  const overlap = [...aTokens].filter((token) => bTokens.has(token)).length;
  const tokenScore = overlap / new Set([...aTokens, ...bTokens]).size;
  return Math.max(edit, tokenScore);
}

function levenshteinSimilarity(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      current[j] = Math.min(
        current[j - 1]! + 1,
        previous[j]! + 1,
        previous[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[right.length]! / Math.max(left.length, right.length);
}

function detectTranscriptLanguage(text: string): SupportedLanguage {
  if (/[\u0c80-\u0cff]/u.test(text)) return 'kn-IN';
  if (/[\u0900-\u097f]/u.test(text)) return 'hi-IN';
  return 'en-IN';
}
