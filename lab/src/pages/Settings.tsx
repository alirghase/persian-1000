import { useEffect, useState } from 'preact/hooks';
import { settings, updateSettings, initSettings } from '../ui/state';
import { bridge, canHostBridge } from '../core/speech/bridge';
import { appearance, setAppearance, type Appearance } from '../ui/appearance';
import { db, deleteEverything, exportAll, importAll, type ExportFile } from '../core/db';
import { spendThisCycle, toolSpendThisCycle, type Spend } from '../core/claude/budget';
import { KeySetup } from './KeySetup';
import { Icon } from '../ui/Icon';
import { SyncCard } from './SyncCard';
import { syncStatus } from '../core/sync';

function Field({ label, hint, children }: { label: string; hint?: string; children: preact.ComponentChildren }) {
  return (
    <label class="field">
      {label}
      {children}
      {hint && <span class="small muted hint">{hint}</span>}
    </label>
  );
}

export function SettingsPage({ focus }: { focus?: string }) {
  const s = settings.value;
  // #/settings/anthropic (from a tool's "Set it up") scrolls to that key's card.
  useEffect(() => {
    if (focus) requestAnimationFrame(() => document.getElementById(`key-${focus}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, [focus]);
  const [spend, setSpend] = useState<Spend | null>(null);
  const [msg, setMsg] = useState('');
  const [sara, setSara] = useState<{ spent: number; chats: number; perChat?: number }>();
  useEffect(() => {
    spendThisCycle(s.monthlyBudgetUsd, s.creditCycleDay).then(setSpend);
  }, [s.monthlyBudgetUsd, s.creditCycleDay]);
  useEffect(() => {
    (async () => {
      const spent = await toolSpendThisCycle('sara', s.creditCycleDay);
      const chats = (await db.sessions.where('tool').equals('sara').toArray()).filter((x) => x.status === 'done');
      const costs = chats.slice(-10).map((x) => (x.analysis as { costUsd?: number } | undefined)?.costUsd ?? 0);
      setSara({ spent, chats: chats.length, ...(costs.length ? { perChat: costs.reduce((a, b) => a + b, 0) / costs.length } : {}) });
    })();
  }, [s.creditCycleDay]);


  const doExport = async () => {
    const file = await exportAll();
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bolbol-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const doImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const n = await importAll(JSON.parse(await f.text()) as ExportFile);
      setMsg(`Imported ${n} rows.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'That file could not be read.');
    }
  };
  const doDelete = async () => {
    const typed = prompt('This deletes all your Bolbol data on this device. Type DELETE to confirm.');
    if (typed !== 'DELETE') return;
    await deleteEverything();
    await initSettings();
    setMsg('Everything was deleted.');
  };

  return (
    <>
      <KeySetup focus={focus} />

      <section class="card stack">
        <h2>Appearance</h2>
        <div class="seg" role="tablist" aria-label="Appearance">
          {(['light', 'dark', 'auto'] as Appearance[]).map((a) => (
            <button key={a} role="tab" aria-selected={appearance.value === a} onClick={() => setAppearance(a)}>
              {a === 'light' ? 'Light' : a === 'dark' ? 'Dark' : 'Auto'}
            </button>
          ))}
        </div>
      </section>

      <a class="card tool ready" href="#/milestones">
        <span class="icon"><Icon name="flag" size={22} /></span>
        <div class="grow">
          <div class="name">Milestones and notifications</div>
          <div class="small muted">What to celebrate, and an evening nudge on your phone.</div>
        </div>
        <span class="go"><Icon name="chevron" size={20} /></span>
      </a>

      <section class="card stack">
        <h2>Budget</h2>
        {spend && (
          <p style={{ margin: 0 }} class={spend.level === 'ok' ? '' : spend.level === 'warn' ? 'banner' : 'error-box'}>
            ${spend.usd.toFixed(2)} of ${s.monthlyBudgetUsd} used this credit cycle (forecast ${spend.forecastUsd.toFixed(2)}).
            {spend.level === 'pause' && ' Extra calls are paused; your daily habits keep working.'}
          </p>
        )}
        <div class="row">
          <div class="grow">
            <Field label="Monthly credit (US$)">
              <input type="number" min={1} value={s.monthlyBudgetUsd} onChange={(e) => updateSettings({ monthlyBudgetUsd: Number(e.currentTarget.value) || 100 })} />
            </Field>
          </div>
          <div class="grow">
            <Field label="Renews on day">
              <input type="number" min={1} max={28} value={s.creditCycleDay} onChange={(e) => updateSettings({ creditCycleDay: Number(e.currentTarget.value) || 26 })} />
            </Field>
          </div>
        </div>
      </section>

      <section class="card stack" id="key-sara">
        <h2>Sara Voice</h2>
        {sara && (
          <p style={{ margin: 0 }} class={sara.spent >= s.saraCapUsd ? 'error-box' : sara.spent >= s.saraCapUsd * 0.8 ? 'banner' : 'small muted'}>
            ${sara.spent.toFixed(2)} of your ${s.saraCapUsd} Sara cap used this credit cycle.{' '}
            {sara.perChat !== undefined
              ? `Your chats cost about $${sara.perChat.toFixed(2)} each, so the cap covers about ${Math.max(0, Math.floor((s.saraCapUsd - sara.spent) / Math.max(sara.perChat, 0.01)))} more.`
              : 'A 15-minute chat is roughly $0.15 to $0.30, so $20 covers a chat most days.'}
            {sara.spent >= s.saraCapUsd && ' Sara is paused until the cycle renews, or raise the cap.'}
          </p>
        )}
        <Field label="Monthly cap for Sara (US$)" hint="Comes out of the monthly credit above. Sara stops at the cap; the rest of Bolbol keeps working.">
          <input type="number" min={0} step={1} value={s.saraCapUsd} onChange={(e) => updateSettings({ saraCapUsd: Math.max(0, Number(e.currentTarget.value) || 0) })} />
        </Field>
        <label class="row" style={{ flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={s.saraAutoSend} onChange={(e) => updateSettings({ saraAutoSend: e.currentTarget.checked })} />
          <span>Send what I say straight away (faster). Turn off to check the words first.</span>
        </label>
      </section>

      <section class="card stack">
        <h2>Speech</h2>
        <Field label="Speech-to-text service" hint="The transcription test will tell you which one hears colloquial Persian best.">
          <select value={s.transcriber} onChange={(e) => updateSettings({ transcriber: e.currentTarget.value as typeof s.transcriber })}>
            <option value="openai">OpenAI</option>
            <option value="azure">Azure Speech</option>
            <option value="bridge">Persian Whisper on my Mac (free)</option>
          </select>
        </Field>
        <BridgeCard />
      </section>

      <section class="card stack">
        <h2>Privacy and study</h2>
        <Field label="Your friend's name" hint="Shown in the app only. It's removed before any text goes to Claude.">
          <input type="text" value={s.friendName ?? ''} onChange={(e) => updateSettings({ friendName: e.currentTarget.value.trim() || undefined })} />
        </Field>
        <Field label="Other names to hide" hint="Family and friends, one per line, in Persian and English spellings.">
          <textarea dir="auto" value={s.redactNames.join('\n')}
            onChange={(e) => updateSettings({ redactNames: e.currentTarget.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
        </Field>
        <Field label="New cards a day">
          <input type="number" min={0} max={100} value={s.dailyNew} onChange={(e) => updateSettings({ dailyNew: Number(e.currentTarget.value) })} />
        </Field>
        <label class="row" style={{ flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={s.showFinglish} onChange={(e) => updateSettings({ showFinglish: e.currentTarget.checked })} />
          <span>Show Finglish (e.g. <i>nemidoonam</i>) under Persian</span>
        </label>
      </section>

      <SyncCard />

      <section class="card stack">
        <h2>Your data</h2>
        <p class="small muted" style={{ margin: 0 }}>
          {syncStatus.value.state === 'off'
            ? 'Everything lives on this device. Turn on Sync above, or export a backup now and then.'
            : 'A copy is kept in your sync account. Delete everything clears this device only; it fills again at the next sync unless you sign out first.'}
        </p>
        <div class="row">
          <button class="btn" onClick={doExport}>Export</button>
          <label class="btn ghost">
            Import
            <input type="file" accept="application/json" hidden onChange={(e) => doImport(e.currentTarget.files?.[0])} />
          </label>
          <button class="btn danger" onClick={doDelete}>Delete everything</button>
        </div>
        {msg && <p class="banner" style={{ margin: 0 }}>{msg}</p>}
      </section>
    </>
  );
}

export const BRIDGE_COMMAND = 'curl -fsSL https://raw.githubusercontent.com/alirghase/bolbol/main/lab/bridge/start.sh | sh';

/** The free Persian Whisper on the Mac: found and paired by itself; here only to show status and how to start it. */
function BridgeCard() {
  const s = settings.value;
  const b = bridge.value;
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(BRIDGE_COMMAND); setCopied(true); } catch { /* select it by hand */ } };
  return (
    <div class="card stack" id="key-bridge" style={{ background: 'var(--soft)', boxShadow: 'none' }}>
      <div style={{ fontWeight: 700 }}>Free Persian Whisper on your Mac</div>
      {b.online ? (
        <div class="small">Connected{b.model ? ` (${b.model.split('/').pop()})` : ''}. Bolbol on this Mac uses it first; it's free and your audio stays on the Mac.</div>
      ) : canHostBridge() ? (
        <>
          <div class="small">Private and free, more accurate on Persian than the browser. Works on the Mac only, not your phone. To start it, open Terminal and paste this (the first time downloads about 0.8 GB):</div>
          <code class="small" style={{ overflowWrap: 'anywhere', direction: 'ltr' }}>{BRIDGE_COMMAND}</code>
          <button class="btn ghost" onClick={copy}>{copied ? 'Copied' : 'Copy the command'}</button>
          <div class="small muted">Leave the Terminal window open. Bolbol finds it by itself within a minute.</div>
        </>
      ) : (
        <div class="small muted">Runs on your Mac only. On the Mac, open Bolbol → Settings to start it.</div>
      )}
      <details>
        <summary class="small">Advanced</summary>
        <div class="stack" style={{ marginBlockStart: 8 }}>
          <Field label="Bridge address" hint="Only change this if you started it on another port.">
            <input type="text" value={s.bridgeUrl} onChange={(e) => updateSettings({ bridgeUrl: e.currentTarget.value.trim() })} />
          </Field>
          <Field label="Pairing code" hint="Filled in by itself when the bridge is running.">
            <input type="password" autocomplete="off" value={s.bridgeToken ?? ''} onChange={(e) => updateSettings({ bridgeToken: e.currentTarget.value.trim() || undefined })} />
          </Field>
        </div>
      </details>
    </div>
  );
}
