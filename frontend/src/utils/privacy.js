const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_RE = /\b(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
// Matches phone patterns with +, parentheses, or separators while avoiding dates (12/06/26) and currency (Rs 80,000)
const PHONE_RE = /(?<!\d)(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,4}\)[\s-]?|\d{3,5}[\s-])\d{3,5}(?:[\s-]?\d{2,5})?(?!\d)/g;

function isLikelyPhone(matchStr, fullText, index) {
  const before = fullText.slice(Math.max(0, index - 8), index).toLowerCase();
  if (/(?:rs\.?|inr|usd|eur|gbp|₹|\$|€|£)\s*$/.test(before)) return false;
  if (matchStr.includes('/') || matchStr.includes(':')) return false;
  const digits = matchStr.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return false;
  return matchStr.startsWith('+') || matchStr.includes('(') || digits.length >= 10;
}

export function detectPii(text) {
  if (!text) return { emails: 0, urls: 0, phones: 0, total: 0 };
  const emails = (text.match(EMAIL_RE) || []).length;
  const urls = (text.match(URL_RE) || []).length;
  let phones = 0;
  for (const m of text.matchAll(PHONE_RE)) {
    if (isLikelyPhone(m[0], text, m.index ?? 0)) {
      phones += 1;
    }
  }
  return { emails, urls, phones, total: emails + urls + phones };
}

export function redactPii(text) {
  if (!text) return '';
  let masked = text.replace(EMAIL_RE, '[EMAIL REDACTED]');
  masked = masked.replace(URL_RE, '[URL REDACTED]');
  masked = masked.replace(PHONE_RE, (match, offset) =>
    isLikelyPhone(match, masked, offset) ? '[PHONE REDACTED]' : match
  );
  return masked;
}
