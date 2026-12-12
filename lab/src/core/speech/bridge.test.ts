import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../db/settings';
import { bridge, canHostBridge, probeBridge } from './bridge';
import { availableTranscribers } from './providers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
afterEach(() => { bridge.value = { online: false }; });

describe('local bridge', () => {
  it('pairs by itself the first time and switches this device to it', async () => {
    const save = vi.fn();
    const f = vi.fn(async () => json({ token: 'abc', model: 'x/persian' })) as unknown as typeof fetch;
    const st = await probeBridge({ ...DEFAULT_SETTINGS, keys: {} }, save, f);
    expect(st.online).toBe(true);
    expect(save).toHaveBeenCalledWith({ bridgeToken: 'abc', transcriber: 'bridge' });
    expect(String((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0])).toBe('http://localhost:8765/pair');
  });

  it("re-pairs after a new code without overriding the learner's choice of service", async () => {
    const save = vi.fn();
    await probeBridge({ ...DEFAULT_SETTINGS, keys: {}, bridgeToken: 'old', transcriber: 'openai' }, save, (async () => json({ token: 'new' })) as unknown as typeof fetch);
    expect(save).toHaveBeenCalledWith({ bridgeToken: 'new' });
  });

  it('stays offline quietly when nothing is running', async () => {
    const st = await probeBridge({ ...DEFAULT_SETTINGS, keys: {} }, vi.fn(), (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch);
    expect(st.online).toBe(false);
  });

  it('comes first while online and drops out when it stops, so tools fall back', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, bridgeToken: 'abc', keys: { openai: 'sk-x' } };
    expect(availableTranscribers(s, true).map((t) => t.id)).toEqual(['bridge', 'openai']);
    expect(availableTranscribers(s, false).map((t) => t.id)).toEqual(['openai']);
  });

  it('never probes from a phone', () => {
    expect(canHostBridge('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(false);
    expect(canHostBridge('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')).toBe(true);
  });
});
