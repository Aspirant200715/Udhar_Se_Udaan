import { describe, expect, it, vi } from 'vitest';
import { LedgerEntryType } from '@udaan/shared';
import { LedgerVoiceExtractor } from './extractor';
import { GroqVoiceUnderstanding, mergeUnderstanding, parseUnderstanding } from './understand';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const khatas = [
  { merchantCustomerId: id(1), displayName: 'Sunita didi', customerName: 'Sunita Devi', phoneLast4: '0002' },
  { merchantCustomerId: id(2), displayName: 'Sunita bhabhi', customerName: 'Sunita Sharma', phoneLast4: '4321' },
  { merchantCustomerId: id(3), displayName: 'Ramesh', customerName: 'Ramesh Kumar', phoneLast4: '0003' },
];
const reply = (content: string, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });

describe('voice understanding', () => {
  const rules = (text: string) => new LedgerVoiceExtractor().extract(text, 'hi-IN', khatas);

  it('flags two customers who share a spoken name and preselects neither', () => {
    const merged = mergeUnderstanding(rules('Sunita 340 udhaar'), null, khatas);
    expect(merged).toMatchObject({ ambiguous: true, suggestedCustomerId: null, aiAssisted: false });
    expect(merged.candidates.map((c) => c.phoneLast4)).toEqual(expect.arrayContaining(['0002', '4321']));
  });

  it('lets the AI pick the right one and fill an amount the rules missed', () => {
    const merged = mergeUnderstanding(rules('4321 wali Sunita ko teen sau chalis udhaar'),
      { merchantCustomerId: id(2), amountPaise: 34_000, type: LedgerEntryType.UDHAAR }, khatas);
    expect(merged).toMatchObject({ suggestedCustomerId: id(2), ambiguous: false, amountPaise: 34_000, aiAssisted: true });
    expect(merged.candidates[0]).toMatchObject({ merchantCustomerId: id(2), score: 1 });
  });

  it('keeps the digits Gnani heard over a different AI amount', () => {
    const merged = mergeUnderstanding(rules('Ramesh 200 jama'), { merchantCustomerId: id(3), amountPaise: 2_000, type: null }, khatas);
    expect(merged).toMatchObject({ amountPaise: 20_000, type: LedgerEntryType.REPAYMENT });
  });

  it('rejects customers outside the list and junk output', () => {
    expect(parseUnderstanding('{"customer": 9, "amountRupees": "340", "type": "LOAN"}', khatas)).toEqual({ merchantCustomerId: null, amountPaise: 34_000, type: null });
    expect(parseUnderstanding('not json', khatas)).toBeNull();
  });

  it('skips a rate-limited model, then falls back to rules when all fail', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(reply('{"customer": 2, "amountRupees": 340, "type": "UDHAAR"}'));
    const groq = new GroqVoiceUnderstanding('k', ['a', 'b'], 1_000, request);
    expect(await groq.understand('Sharma wali Sunita 340', khatas)).toMatchObject({ merchantCustomerId: id(2) });
    expect(JSON.parse(request.mock.calls[1]![1]!.body as string).model).toBe('b');
    request.mockReset();
    request.mockResolvedValueOnce(new Response('{"error":{"code":"json_validate_failed"}}', { status: 400 }))
      .mockResolvedValueOnce(reply('{"customer": 3, "amountRupees": 200, "type": "REPAYMENT"}'));
    expect(await new GroqVoiceUnderstanding('k', ['a', 'b'], 1_000, request).understand('Ramesh 200 wapas', khatas)).toMatchObject({ merchantCustomerId: id(3) });
    request.mockRejectedValue(new Error('offline'));
    expect(await groq.understand('x', khatas)).toBeNull();
  });
});
