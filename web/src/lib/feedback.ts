import { apiPost } from './api';

export type FeedbackKind = 'problem' | 'idea';

/** A problem or an idea, sent to the team (server/feedback.py) */
export const sendFeedback = (kind: FeedbackKind, text: string, contact = '') =>
  apiPost<{ ok: boolean }>('feedback', { kind, text, page: location.pathname, contact: contact.trim() }, 15000);

// ---- Script errors on people's devices ----
// Sent quietly so problems are seen without anyone having to report them: a few per visit at most, each message once, and
// never what comes from a browser extension or the known harmless ones.
const MAX_PER_VISIT = 5;
const sent = new Set<string>();
const HARMLESS = /ResizeObserver loop|Script error\.?$|Load failed|Failed to fetch|NetworkError|AbortError|The user aborted|chrome-extension:|moz-extension:|safari-extension:/i;

function report(message: string, stack = '') {
  if (!message || HARMLESS.test(message) || HARMLESS.test(stack) || sent.size >= MAX_PER_VISIT || sent.has(message)) return;
  sent.add(message);
  const text = [message, stack.split('\n').slice(0, 8).join('\n')].filter(Boolean).join('\n').slice(0, 3000);
  apiPost('feedback', { kind: 'error', text, page: location.pathname }, 10000).catch(() => { /* never mind */ });
}

export function reportErrors() {
  if (!import.meta.env.PROD) return;         // while developing, the console is enough
  window.addEventListener('error', (e) => report(String(e.message || ''), e.error?.stack || `${e.filename || ''}:${e.lineno || ''}`));
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    report(r instanceof Error ? `${r.name}: ${r.message}` : String(r ?? ''), r instanceof Error ? r.stack || '' : '');
  });
}
