import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LedgerVoiceExtractor, matchCandidates } from './extractor';

type Fixture = {
  transcript: string;
  language: 'hi-IN' | 'kn-IN' | 'en-IN';
  customerName: string;
  amountPaise: number;
  type: 'UDHAAR' | 'REPAYMENT';
};

const fixtures = JSON.parse(readFileSync(resolve(process.cwd(), 'src/modules/voice/fixtures/phrases.json'), 'utf8')) as Fixture[];
const extractor = new LedgerVoiceExtractor();

describe('voice phrase fixtures', () => {
  it('extracts name, integer paise, transaction type, and language for all ten Hindi/Kannada/Hinglish samples', () => {
    expect(fixtures).toHaveLength(10);
    for (const fixture of fixtures) {
      expect(extractor.extract(fixture.transcript, fixture.language, [])).toMatchObject({
        transcript: fixture.transcript,
        language: fixture.language,
        customerName: fixture.customerName,
        candidates: [],
        amountPaise: fixture.amountPaise,
        type: fixture.type,
      });
    }
  });

  it('does not guess a khata ID for an unknown name and suggests only good fuzzy matches', () => {
    const rows = [
      { merchantCustomerId: 'owned-id', displayName: 'Sunita Didi', customerName: 'Sunita Sharma' },
      { merchantCustomerId: 'other-id', displayName: 'Mohan', customerName: 'Mohan Kumar' },
    ];
    const unknown = extractor.extract('Unknown person, 340 udhaar', 'en-IN', rows);
    expect(unknown.customerName).toBe('Unknown person');
    expect(unknown.candidates).toEqual([]);

    const known = extractor.extract('Sunita didi, ₹340 udhaar', 'en-IN', rows);
    expect(known.candidates[0]).toMatchObject({ merchantCustomerId: 'owned-id', score: 1 });
    expect(matchCandidates('Sunita', rows).map((candidate) => candidate.merchantCustomerId)).toEqual(['owned-id']);
  });

  it('requires manual review rather than guessing when the utterance has two amounts or no amount/type', () => {
    const twoAmounts = extractor.extract('Sunita got ₹340 udhaar and paid ₹100', 'en-IN', []);
    expect(twoAmounts.amountPaise).toBeNull();
    expect(twoAmounts.type).toBe('REPAYMENT');
    expect(twoAmounts.confidence).toBeLessThan(0.7);

    const unclear = extractor.extract('Please write something for Sunita', 'en-IN', []);
    expect(unclear.amountPaise).toBeNull();
    expect(unclear.type).toBeNull();
    expect(unclear.confidence).toBeLessThan(0.7);
  });

  it('parses Hindi/Kannada digit scripts and rupee/paise words as integer paise', () => {
    expect(extractor.extract('सीमा को ३४० रुपये उधार', 'hi-IN', []).amountPaise).toBe(34_000);
    expect(extractor.extract('ರವಿ, ೫೦ ರೂಪಾಯಿ ಸಾಲ', 'kn-IN', []).amountPaise).toBe(5_000);
  });

  it('reads "likh do" / "दे दो" as a request, not ₹2, and keeps filler out of the name', () => {
    const rows = [{ merchantCustomerId: 'a', displayName: 'Sunita didi', customerName: 'Sunita Devi' }];
    expect(extractor.extract('Sunita didi ko 340 rupaye udhaar likh do', 'hi-IN', rows)).toMatchObject({ amountPaise: 34_000, customerName: 'Sunita' });
    expect(extractor.extract('सुनीता दीदी को दो सौ उधार दे दो', 'hi-IN', rows)).toMatchObject({ amountPaise: 20_000, customerName: 'सुनीता' });
    expect(extractor.extract('Sunita ko do rupaye udhaar', 'hi-IN', rows).amountPaise).toBe(200);
  });
});
