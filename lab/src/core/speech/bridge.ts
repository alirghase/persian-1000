import { signal } from '@preact/signals';
import type { Settings } from '../db/settings';

/**
 * Finds the local bridge (lab/bridge: a Persian Whisper on the learner's Mac) and pairs with it by
 * itself, so there is nothing to paste. The bridge's GET /pair hands its code only to Bolbol's own
 * origin. While it answers, it is the first transcriber; when it stops, Bolbol falls back to
 * OpenAI, Azure or the browser without a word.
 */
export interface BridgeState { online: boolean; model?: string; checkedAt?: number }
export const bridge = signal<BridgeState>({ online: false });

export function bridgeOnline(): boolean {
  return bridge.value.online;
}

/** Phones and tablets can't run the bridge, so they never probe localhost. */
export function canHostBridge(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return !/iPhone|iPad|iPod|Android|Mobile/i.test(ua);
}

type Save = (patch: Partial<Settings>) => unknown;

/** One check: pair if the bridge is there (and switch this device to it the first time). Never throws. */
export async function probeBridge(s: Settings, save: Save, fetcher: typeof fetch = fetch): Promise<BridgeState> {
  const base = (s.bridgeUrl || 'http://localhost:8765').replace(/\/$/, '');
  const get = (path: string, headers?: Record<string, string>) =>
    fetcher(`${base}${path}`, { headers, signal: AbortSignal.timeout(2000) });
  let next: BridgeState = { online: false, checkedAt: Date.now() };
  try {
    const res = await get('/pair');
    if (res.ok) {
      const p = (await res.json()) as { token?: unknown; model?: unknown };
      if (typeof p.token === 'string' && p.token) {
        next = { online: true, model: typeof p.model === 'string' ? p.model : undefined, checkedAt: next.checkedAt };
        // First pairing on this device: use it from now on. Device-only settings, so the phone keeps its own.
        if (s.bridgeToken !== p.token) await save({ bridgeToken: p.token, ...(s.bridgeToken ? {} : { transcriber: 'bridge' as const }) });
      }
    } else if (res.status === 404 && s.bridgeToken) {
      // An older bridge without /pair, paired by hand: it's there if /health answers.
      const h = await get('/health', { Authorization: `Bearer ${s.bridgeToken}` });
      if (h.ok) next = { online: true, model: ((await h.json()) as { model?: string }).model, checkedAt: next.checkedAt };
    }
  } catch {
    // Not running (or the browser blocks localhost): stay offline, quietly.
  }
  bridge.value = next;
  return next;
}

/** Check now, every minute, and whenever the app comes back to the front. */
export function watchBridge(getSettings: () => Settings, save: Save): () => void {
  if (!canHostBridge()) return () => {};
  const check = () => void probeBridge(getSettings(), save);
  check();
  const id = setInterval(check, 60_000);
  const onShow = () => { if (document.visibilityState === 'visible') check(); };
  document.addEventListener('visibilitychange', onShow);
  return () => { clearInterval(id); document.removeEventListener('visibilitychange', onShow); };
}
