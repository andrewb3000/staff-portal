/**
 * The reCAPTCHA v3 score a `recaptcha` FraudProvider recorded, read from its
 * raw response (`{"recaptcha_score": 0.9}`). Google scores 0.0 to 1.0, where
 * higher is more likely human; the provider's own fraud score is the risk that
 * score added, so 0 for a human. Showing Google's score stops a reviewer
 * reading the fraud score as the reCAPTCHA one.
 *
 * - `undefined`: not a reCAPTCHA response.
 * - `null`: a reCAPTCHA response with no score recorded.
 * - a number: the score.
 */
export function parseRecaptchaScore(raw: string | undefined): number | null | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('recaptcha_score' in parsed)) return undefined;
    const score = (parsed as { recaptcha_score: unknown }).recaptcha_score;
    if (score === null) return null;
    return typeof score === 'number' && Number.isFinite(score) ? score : undefined;
  } catch {
    return undefined;
  }
}

/** Google's guidance: under 0.5 is more likely a bot. */
export const RECAPTCHA_HUMAN_THRESHOLD = 0.5;

export function isLikelyHuman(score: number): boolean {
  return score >= RECAPTCHA_HUMAN_THRESHOLD;
}
