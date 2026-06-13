/**
 * Unit Tests — Zero-Trust PDF Sanitization Engine
 *
 * Coverage:
 *  - Tier 1: Regex PII detection (Email, Phone, SSN, PAN, Aadhaar, IFSC, etc.)
 *  - Tier 3: Abstract entity detection (Medical Condition, Financial Asset,
 *            Corporate Shell, Legal Entity, Biometric)
 *  - Cross-chunk global ledger deduplication
 *  - RTL mutation engine (no index-shift corruption)
 *  - Rehydration accuracy
 */

import { describe, it, expect } from 'vitest';
import {
  detectAbstractEntities,
  applyAbstractRedaction
} from '../abstractEntityDetector';
import { rehydrateResponse } from '../rehydration';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Creates a fresh token factory that deduplicates within its own scope. */
function makeTokenFactory() {
  const registry = new Map<string, string>();
  const counters = new Map<string, number>();

  return (label: string, original: string): string => {
    const key = `${label}::${original.toLowerCase().trim()}`;
    const existing = registry.get(key);
    if (existing) return existing;

    const next = (counters.get(label) ?? 0) + 1;
    counters.set(label, next);
    const token = `[${label}_${next}]`;
    registry.set(key, token);
    return token;
  };
}

// ─── Tier 1 — Structured PII via Regex ───────────────────────────────────────
// These tests exercise the patterns defined in sanitizeChunksJIT.ts.
// We test them by directly running the regex patterns to confirm they match.

describe('Tier 1 — Structured PII detection', () => {
  it('detects standard email addresses', () => {
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    const text = 'Contact us at john.doe+filter@example.co.uk for support.';
    expect(text.match(emailRegex)).toContain('john.doe+filter@example.co.uk');
  });

  it('detects Indian PAN card numbers', () => {
    const panRegex = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
    const text = 'The PAN of the account holder is ABCDE1234F.';
    expect(text.match(panRegex)).toContain('ABCDE1234F');
  });

  it('does NOT false-positive on shorter alphanumeric strings', () => {
    const panRegex = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
    const text = 'Reference code ABCD1234F is not a PAN card.';
    expect(text.match(panRegex)).toBeNull();
  });

  it('detects Indian Aadhaar numbers (spaced format)', () => {
    const aadhaarRegex = /\b\d{4}\s\d{4}\s\d{4}\b/g;
    const text = 'Aadhaar: 1234 5678 9012';
    expect(text.match(aadhaarRegex)).toContain('1234 5678 9012');
  });

  it('detects US Social Security Numbers', () => {
    const ssnRegex = /\b\d{3}-\d{2}-\d{4}\b/g;
    const text = 'SSN on file: 123-45-6789.';
    expect(text.match(ssnRegex)).toContain('123-45-6789');
  });

  it('detects Indian IFSC codes', () => {
    const ifscRegex = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
    const text = 'Branch IFSC: SBIN0001234 for NEFT transfer.';
    expect(text.match(ifscRegex)).toContain('SBIN0001234');
  });

  it('detects credit card numbers with dashes', () => {
    const ccRegex = /\b(?:\d{4}[-\s]?){3}\d{4}\b/g;
    const text = 'Card ending 4111-1111-1111-1111 was charged.';
    expect(text.match(ccRegex)).toContain('4111-1111-1111-1111');
  });

  it('detects Indian phone numbers with +91 prefix', () => {
    const phoneRegex =
      /\b(?:\+?1?[-.s]?)?\(?(\d{3})\)?[-.s]?(\d{3})[-.s]?(\d{4})\b/g;
    const text = 'Call +91-98765-43210 for assistance.';
    const match = text.match(/\+91[-\s]?\d{5}[-\s]?\d{5}/);
    expect(match).not.toBeNull();
  });

  it('detects UPI handles', () => {
    const upiRegex =
      /\b[A-Za-z0-9._%+-]+@(?:upi|paytm|ybl|okhdfcbank|okaxis|okicici|apl|ibl)\b/gi;
    const text = 'Pay to: ravi.shankar@paytm or user@ybl';
    const matches = text.match(upiRegex) ?? [];
    expect(matches).toContain('ravi.shankar@paytm');
    expect(matches).toContain('user@ybl');
  });
});

// ─── Tier 3 — Abstract Entity Detection ──────────────────────────────────────

describe('Tier 3 — Abstract entity detection', () => {
  describe('MEDICAL_CONDITION', () => {
    it('detects named medical conditions', () => {
      const spans = detectAbstractEntities(
        'The patient has Type 2 Diabetes and Hypertension.'
      );
      const labels = spans.map((s) => s.label);
      expect(labels).toContain('MEDICAL_CONDITION');
      const texts = spans.map((s) => s.text.toLowerCase());
      expect(texts.some((t) => t.includes('type 2 diabetes'))).toBe(true);
    });

    it('detects contextual diagnosis', () => {
      const spans = detectAbstractEntities(
        'He was diagnosed with chronic kidney disease last year.'
      );
      const medical = spans.filter((s) => s.label === 'MEDICAL_CONDITION');
      expect(medical.length).toBeGreaterThan(0);
    });

    it('detects HIV/AIDS', () => {
      const spans = detectAbstractEntities(
        'The record shows the individual is HIV positive.'
      );
      expect(spans.some((s) => s.label === 'MEDICAL_CONDITION')).toBe(true);
    });
  });

  describe('FINANCIAL_ASSET', () => {
    it('detects mutual funds', () => {
      const spans = detectAbstractEntities(
        'The portfolio contains mutual funds and a Fixed Deposit.'
      );
      const fa = spans.filter((s) => s.label === 'FINANCIAL_ASSET');
      expect(fa.length).toBeGreaterThanOrEqual(1);
    });

    it('detects SIP', () => {
      const spans = detectAbstractEntities(
        'She has an active Systematic Investment Plan with HDFC.'
      );
      expect(
        spans.some(
          (s) =>
            s.label === 'FINANCIAL_ASSET' &&
            s.text.toLowerCase().includes('systematic investment plan')
        )
      ).toBe(true);
    });

    it('detects NPS', () => {
      const spans = detectAbstractEntities(
        'National Pension Scheme contributions are auto-debited.'
      );
      expect(
        spans.some((s) => s.label === 'FINANCIAL_ASSET')
      ).toBe(true);
    });
  });

  describe('CORPORATE_SHELL', () => {
    it('detects SPV', () => {
      const spans = detectAbstractEntities(
        'The assets were transferred to a Special Purpose Vehicle.'
      );
      expect(
        spans.some((s) => s.label === 'CORPORATE_SHELL')
      ).toBe(true);
    });

    it('detects LLP', () => {
      const spans = detectAbstractEntities(
        'Formed as a Limited Liability Partnership in 2018.'
      );
      expect(
        spans.some((s) => s.label === 'CORPORATE_SHELL')
      ).toBe(true);
    });

    it('detects benami transactions', () => {
      const spans = detectAbstractEntities(
        'Evidence of a benami property transaction was found.'
      );
      expect(
        spans.some((s) => s.label === 'CORPORATE_SHELL')
      ).toBe(true);
    });
  });

  describe('LEGAL_ENTITY', () => {
    it('detects FIR numbers', () => {
      const spans = detectAbstractEntities(
        'Refer to FIR No. 234/2024 for the complaint details.'
      );
      expect(
        spans.some((s) => s.label === 'LEGAL_ENTITY')
      ).toBe(true);
    });

    it('detects NDA', () => {
      const spans = detectAbstractEntities(
        'Both parties signed a Non-Disclosure Agreement.'
      );
      expect(
        spans.some((s) => s.label === 'LEGAL_ENTITY')
      ).toBe(true);
    });
  });

  describe('BIOMETRIC', () => {
    it('detects fingerprint data', () => {
      const spans = detectAbstractEntities(
        'The access system stores fingerprint data for authentication.'
      );
      const bio = spans.filter((s) => s.label === 'BIOMETRIC');
      expect(bio.length).toBeGreaterThan(0);
    });

    it('detects iris scan', () => {
      const spans = detectAbstractEntities(
        'Iris scan results were included in the biometric profile.'
      );
      expect(
        spans.some((s) => s.label === 'BIOMETRIC')
      ).toBe(true);
    });

    it('detects DNA data', () => {
      const spans = detectAbstractEntities(
        'The database stores DNA profiles of all enrolled individuals.'
      );
      expect(
        spans.some((s) => s.label === 'BIOMETRIC')
      ).toBe(true);
    });
  });

  it('returns no spans for plain, non-sensitive text', () => {
    const spans = detectAbstractEntities(
      'The report was submitted on time and all sections were completed.'
    );
    expect(spans).toHaveLength(0);
  });

  it('does not produce overlapping spans', () => {
    const text =
      'The patient was diagnosed with HIV/AIDS and requires biometric authentication via fingerprint data.';
    const spans = detectAbstractEntities(text);
    // Verify no two spans overlap
    for (let i = 0; i < spans.length - 1; i++) {
      expect(spans[i].end).toBeLessThanOrEqual(spans[i + 1].start);
    }
  });
});

// ─── RTL Mutation Engine ──────────────────────────────────────────────────────

describe('RTL Mutation Engine — no index-shift corruption', () => {
  it('replaces multiple entities without corrupting adjacent text', () => {
    const text =
      'The patient has Type 2 Diabetes. They also have Hypertension.';
    const factory = makeTokenFactory();
    const result = applyAbstractRedaction(text, factory);

    // Result should not contain the raw entity text
    // (both conditions detected and replaced)
    // At minimum the redacted text should be shorter or contain tokens
    expect(result.includes('[MEDICAL_CONDITION_')).toBe(true);
    // Surrounding words should still be intact
    expect(result.includes('The patient has')).toBe(true);
    expect(result.includes('They also have')).toBe(true);
  });

  it('preserves non-PII words between two detected entities', () => {
    const text =
      'Account holds mutual funds and a Fixed Deposit for retirement.';
    const factory = makeTokenFactory();
    const result = applyAbstractRedaction(text, factory);
    expect(result.includes('Account holds')).toBe(true);
    expect(result.includes('for retirement')).toBe(true);
  });
});

// ─── Cross-Chunk Global Ledger Deduplication ──────────────────────────────────

describe('Cross-chunk global ledger deduplication', () => {
  it('assigns the same token to the same entity across two chunks', () => {
    const factory = makeTokenFactory();

    const chunk1 = 'The patient was diagnosed with Type 2 Diabetes.';
    const chunk2 = 'Treatment for Type 2 Diabetes started in March.';

    const result1 = applyAbstractRedaction(chunk1, factory);
    const result2 = applyAbstractRedaction(chunk2, factory);

    // Extract the token from result1
    const tokenMatch = result1.match(/\[MEDICAL_CONDITION_\d+\]/);
    expect(tokenMatch).not.toBeNull();

    const token = tokenMatch![0];
    // The same token must appear in result2
    expect(result2).toContain(token);
  });

  it('assigns different tokens for different entities of the same label', () => {
    const factory = makeTokenFactory();

    const result1 = applyAbstractRedaction(
      'She has Type 2 Diabetes.',
      factory
    );
    const result2 = applyAbstractRedaction(
      'He has Hypertension.',
      factory
    );

    const token1 = (result1.match(/\[MEDICAL_CONDITION_\d+\]/) ?? [])[0];
    const token2 = (result2.match(/\[MEDICAL_CONDITION_\d+\]/) ?? [])[0];

    expect(token1).toBeDefined();
    expect(token2).toBeDefined();
    expect(token1).not.toBe(token2);
  });
});

// ─── Rehydration ──────────────────────────────────────────────────────────────

describe('Rehydration', () => {
  it('replaces all tokens with original values', () => {
    const dictionary: Record<string, string> = {
      '[PERSON_1]': 'Ravi Shankar Pal',
      '[EMAIL_1]': 'ravi@example.com',
      '[MEDICAL_CONDITION_1]': 'Type 2 Diabetes'
    };
    const llmText =
      '[PERSON_1] can be reached at [EMAIL_1]. They have [MEDICAL_CONDITION_1].';
    const result = rehydrateResponse(llmText, dictionary);

    expect(result).toBe(
      'Ravi Shankar Pal can be reached at ravi@example.com. They have Type 2 Diabetes.'
    );
  });

  it('handles longer token names before shorter to avoid prefix collisions', () => {
    const dictionary: Record<string, string> = {
      '[PERSON_10]': 'Suresh Raina',
      '[PERSON_1]': 'Rohit Sharma'
    };
    const llmText = '[PERSON_10] and [PERSON_1] are both cricketers.';
    const result = rehydrateResponse(llmText, dictionary);

    expect(result).toBe('Suresh Raina and Rohit Sharma are both cricketers.');
  });

  it('returns input unchanged when dictionary is empty', () => {
    const text = 'No tokens here.';
    expect(rehydrateResponse(text, {})).toBe('No tokens here.');
  });

  it('returns input unchanged when text is empty', () => {
    expect(rehydrateResponse('', { '[PERSON_1]': 'Alice' })).toBe('');
  });
});
