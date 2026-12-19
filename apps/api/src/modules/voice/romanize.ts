// Rough Devanagari/Kannada → Latin, only for matching spoken names ("सुनीता", "ರಮೇಶ್") against khata
// names typed in English ("Sunita didi", "Ramesh"). Not a display transliteration.
const VOWELS: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ii', उ: 'u', ऊ: 'uu', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au',
  ಅ: 'a', ಆ: 'aa', ಇ: 'i', ಈ: 'ii', ಉ: 'u', ಊ: 'uu', ಋ: 'ri', ಎ: 'e', ಏ: 'ee', ಐ: 'ai', ಒ: 'o', ಓ: 'oo', ಔ: 'au',
};
const MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
  'ಾ': 'aa', 'ಿ': 'i', 'ೀ': 'ii', 'ು': 'u', 'ೂ': 'uu', 'ೃ': 'ri', 'ೆ': 'e', 'ೇ': 'ee', 'ೈ': 'ai', 'ೊ': 'o', 'ೋ': 'oo', 'ೌ': 'au',
};
const CONSONANTS: Record<string, string> = {};
const row = (chars: string, latin: string[]) => [...chars].forEach((c, i) => { CONSONANTS[c] = latin[i]!; });
const LATIN = ['k', 'kh', 'g', 'gh', 'n', 'ch', 'chh', 'j', 'jh', 'n', 't', 'th', 'd', 'dh', 'n', 't', 'th', 'd', 'dh', 'n',
  'p', 'ph', 'b', 'bh', 'm', 'y', 'r', 'l', 'v', 'sh', 'sh', 's', 'h'];
row('कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह', LATIN);
row('ಕಖಗಘಙಚಛಜಝಞಟಠಡಢಣತಥದಧನಪಫಬಭಮಯರಲವಶಷಸಹ', LATIN);
CONSONANTS['ळ'] = 'l'; CONSONANTS['ಳ'] = 'l';
const VIRAMA = new Set(['्', '್']);
const NASAL = new Set(['ं', 'ँ', 'ಂ']);

export function romanize(text: string): string {
  let out = '';
  let inherent = false; // the consonant just written still carries its implicit "a"
  for (const ch of text) {
    if (CONSONANTS[ch]) {
      out += CONSONANTS[ch] + 'a';
      inherent = true;
    } else if (MATRAS[ch] !== undefined) {
      if (inherent) out = out.slice(0, -1);
      out += MATRAS[ch];
      inherent = false;
    } else if (VIRAMA.has(ch)) {
      if (inherent) out = out.slice(0, -1);
      inherent = false;
    } else if (NASAL.has(ch)) {
      out += 'n'; inherent = false;
    } else if (VOWELS[ch]) {
      out += VOWELS[ch]; inherent = false;
    } else if (ch === '़') {
      // nukta: keep the base consonant
    } else {
      // Word end: Hindi drops the final implicit "a" (रमेश → ramesh).
      if (inherent && /[\s\p{P}]/u.test(ch)) out = out.slice(0, -1);
      out += ch;
      inherent = false;
    }
  }
  if (inherent) out = out.slice(0, -1);
  return out;
}

/** Spelling-insensitive form for comparing names: long vowels folded (sunitaa/suneeta → sunita). */
export function foldVowels(latin: string): string {
  return latin.replace(/aa/gu, 'a').replace(/ii|ee/gu, 'i').replace(/uu|oo/gu, 'u').replace(/w/gu, 'v');
}
