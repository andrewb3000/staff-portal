import { isLikelyHuman, parseRecaptchaScore } from './recaptcha';
import { describe, expect, it } from 'vitest';

describe('parseRecaptchaScore', () => {
  it('reads the score from a recaptcha provider response', () => {
    expect(parseRecaptchaScore('{"recaptcha_score":0.9}')).toBe(0.9);
    expect(parseRecaptchaScore('{"recaptcha_score":0}')).toBe(0);
  });

  it('returns null when the provider recorded no score', () => {
    expect(parseRecaptchaScore('{"recaptcha_score":null}')).toBeNull();
  });

  it('returns undefined for anything that is not a recaptcha response', () => {
    expect(parseRecaptchaScore(undefined)).toBeUndefined();
    expect(parseRecaptchaScore('')).toBeUndefined();
    expect(parseRecaptchaScore('not json')).toBeUndefined();
    expect(parseRecaptchaScore('{"risk_score":0.23}')).toBeUndefined();
    expect(parseRecaptchaScore('{"recaptcha_score":"0.9"}')).toBeUndefined();
    expect(parseRecaptchaScore('null')).toBeUndefined();
  });
});

describe('isLikelyHuman', () => {
  it('treats 0.5 and above as likely human', () => {
    expect(isLikelyHuman(0.9)).toBe(true);
    expect(isLikelyHuman(0.5)).toBe(true);
    expect(isLikelyHuman(0.49)).toBe(false);
    expect(isLikelyHuman(0)).toBe(false);
  });
});
