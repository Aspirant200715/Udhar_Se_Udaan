import { describe, expect, it } from 'vitest';
import type { KFS } from '@udaan/shared';
import { AGENT_LANGUAGES, AGENT_TOPICS, agentAnswer, agentQuestion, kfsScript } from './agentScript';

const kfs: KFS = {
  lender: 'Demo lending partner (simulated)', limitPaise: 85_000, interestFreeDays: 30, annualRatePct: '0.00',
  lateFeePaise: 5_000, processingFeePaise: 0, grievanceContact: 'grievance@udaan.example', version: 'kfs-v1-abc',
};

describe('vernacular agent script', () => {
  it('has a question and answer for every topic in every language, quoting the actual terms', () => {
    for (const { code } of AGENT_LANGUAGES) {
      for (const topic of AGENT_TOPICS) {
        expect(agentQuestion(code, topic).length).toBeGreaterThan(3);
        expect(agentAnswer(code, topic).length).toBeGreaterThan(20);
      }
      expect(agentAnswer(code, 'cost', { interestFreeDays: 45, lateFeePaise: 5_000 })).toContain('45');
      expect(agentAnswer(code, 'late', { interestFreeDays: 30, lateFeePaise: 7_500 })).toContain('₹75');
    }
  });

  it('never calls the invitation an approval', () => {
    for (const { code } of AGENT_LANGUAGES) {
      for (const topic of AGENT_TOPICS) expect(agentAnswer(code, topic).toLowerCase()).not.toMatch(/\bapproved\b/);
    }
  });

  it('reads the exact KFS terms aloud', () => {
    for (const { code } of AGENT_LANGUAGES) {
      const text = kfsScript(kfs, code);
      for (const part of ['₹850', '30', '0.00', '₹50', 'grievance@udaan.example']) expect(text).toContain(part);
    }
  });
});
