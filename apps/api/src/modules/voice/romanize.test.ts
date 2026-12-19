import { describe, expect, it } from 'vitest';
import { matchCandidates } from './extractor';
import { foldVowels, romanize } from './romanize';

const khatas = [
  { merchantCustomerId: 'a', displayName: 'Sunita didi', customerName: 'Sunita Devi' },
  { merchantCustomerId: 'b', displayName: 'Ramesh', customerName: 'Ramesh Kumar' },
  { merchantCustomerId: 'c', displayName: 'Lakshmi amma', customerName: 'Lakshmi Bai' },
  { merchantCustomerId: 'd', displayName: 'Savita didi', customerName: 'Savita Devi' },
];

describe('spoken names in Hindi or Kannada script', () => {
  it('romanizes Devanagari and Kannada with schwa deletion', () => {
    expect(foldVowels(romanize('सुनीता'))).toBe('sunita');
    expect(romanize('रमेश')).toBe('ramesh');
    expect(romanize('ರಮೇಶ್')).toBe('rameesh');
    expect(foldVowels(romanize('लक्ष्मी'))).toBe('lakshmi');
  });

  it('matches them to khata names typed in English, best first', () => {
    expect(matchCandidates('सुनीता', khatas)[0]).toMatchObject({ merchantCustomerId: 'a' });
    expect(matchCandidates('सुनीता दीदी', khatas)[0]).toMatchObject({ merchantCustomerId: 'a' });
    expect(matchCandidates('ರಮೇಶ್', khatas)[0]).toMatchObject({ merchantCustomerId: 'b' });
    expect(matchCandidates('लक्ष्मी', khatas)[0]).toMatchObject({ merchantCustomerId: 'c' });
    expect(matchCandidates('Sunita', khatas)[0]).toMatchObject({ merchantCustomerId: 'a' });
  });
});
