import { useEffect, useRef, useState } from 'preact/hooks';
import { db, londonDate, type SessionRow } from '../../core/db';
import { estimateUsd } from '../../core/claude/models';
import { availableTranscribers, canHostBridge, startRecording, type Recording } from '../../core/speech';
import { canRecognise, captionAll, type Captioning } from '../../core/speech/browser-stt';
import { settings } from '../../ui/state';
import { go } from '../../ui/router';
import { FaText } from '../../ui/FaText';
import { CardReview } from '../../ui/CardReview';
import { Mixed } from '../../ui/Mixed';
import {
  FREE_MAX_SEC, MODES, analyseStep, createMirror, deleteMirror, errorsPerMin, history, lastSelfTestTopic, mirrorSessions, nextRound,
  saveRound, saveStep, saveTypedText, topicFor, transcribeStep, wpmOf, type MirrorState, type Mode,
} from './logic';
import { PASS_MARKS, passes, phaseOn } from './passmarks';

const ACCENT = 'var(--accent, var(--lapis))';
const BREAK_SEC = 30;

export function Mirror({ sub }: { sub?: string }) {
  // #/tool/mirror/free opens a mode directly (Today's Daily Three is free talk); anything else is a session id.
  if (sub && sub in MODES) return <Home initial={sub as Mode} />;
  return sub ? <SessionView id={sub} /> : <Home />;
}

function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A short two-note chime at the end of a round (no audio file needed). */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.2, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.4);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.45);
    });
    navigator.vibrate?.(200);
  } catch {
    // No audio: the screen still shows the round ended.
  }
}

function Home({ initial = '432' }: { initial?: Mode }) {
  const today = londonDate();
  const [mode, setMode] = useState<Mode>(initial);
  const [n, setN] = useState(0);
  const [lastTest, setLastTest] = useState<string | undefined>();
  const [past, setPast] = useState<SessionRow[]>([]);
  const [hist, setHist] = useState<Awaited<ReturnType<typeof history>>>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    lastSelfTestTopic().then(setLastTest);
    mirrorSessions().then(setPast);
    history().then(setHist);
  }, []);
  const topic = topicFor(mode, today, n, lastTest);
  const phase = phaseOn(today);
  const mark = PASS_MARKS.find((m) => m.phase === phase)!;
  const start = async () => {
    setBusy(true);
    const s = await createMirror(mode, topic);
    go(`/tool/mirror/${s.id}`);
  };
  const stt = availableTranscribers(settings.value);
  const hasStt = stt.length > 0;
  const hasTimes = stt.some((t) => t.caps.words);

  return (
    <>
      <section class="card stack">
        <div class="seg" role="tablist" aria-label="Mode">
          {(['432', 'free', 'benchmark', 'self-test'] as Mode[]).map((m) => (
            <button role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setN(0); }}>{m === 'self-test' ? 'Test' : MODES[m].name}</button>
          ))}
        </div>
        <p class="muted" style={{ margin: 0 }}>{MODES[mode].blurb}</p>
        <div class="card" style={{ background: 'var(--soft)', boxShadow: 'none' }}>
          <div class="small muted" style={{ fontWeight: 700 }}>{mode === 'free' ? 'IDEA, IF YOU WANT ONE' : 'YOUR TOPIC'}</div>
          <div style={{ fontSize: "1.45rem", fontWeight: 700, marginBlock: "6px", lineHeight: 1.7 }}><FaText as="div">{topic.fa}</FaText></div>
          <div class="muted">{topic.en}</div>
          {mode !== 'self-test' && <button class="btn ghost" style={{ padding: '4px 10px', marginBlockStart: 8 }} onClick={() => setN(n + 1)}>Another topic</button>}
        </div>
        {!hasStt && (
          <div class="banner">
            {canRecognise()
              ? 'No key needed: your browser listens while you speak (less accurate), and you can fix the words after.'
              : "No key needed: you speak, then type or paste roughly what you said, and Bolbol measures it."}{' '}
            For accurate scores, {canHostBridge() ? <><a href="#/settings/bridge">start the free Persian Whisper on this Mac</a> or </> : ''}<a href="#/settings/openai">add an OpenAI key</a> (about 2p for a Daily Three).
          </div>
        )}
        {stt[0]?.id === 'bridge' && <div class="small muted">Listening with the free Persian Whisper on this Mac. Audio stays here.</div>}
        {hasStt && !hasTimes && stt[0]?.id !== 'bridge' && <div class="banner">Words per minute works with OpenAI, but pauses need word timings: <a href="#/settings/azureSpeech">add your Azure Speech key</a>.</div>}
        <button class="btn" disabled={busy} onClick={start}>Start {MODES[mode].rounds.length > 1 ? 'round 1' : 'speaking'}</button>
        <p class="small muted" style={{ margin: 0 }}>
          Recordings stay on this phone. Speed and pauses are measured here; the transcript goes to Claude for your 3 fixes, about ${estimateUsd('correct', 9000, 2500).toFixed(2)} a session.
        </p>
      </section>

      <section class="card stack">
        <h3 style={{ margin: 0 }}>Phase {phase} pass mark</h3>
        <div class="muted">{mark.label}</div>
        {hist.length ? (
          <div class="stack" style={{ gap: 6 }}>
            {hist.slice(-8).map((h) => {
              const ok = passes(mark, { wpm: h.wpm, maxPauseSec: h.maxPauseSec ?? Infinity, ...(h.errorsPerMin !== undefined ? { errorsPerMin: h.errorsPerMin } : {}) });
              return (
                <div class="row small">
                  <span class="grow">{new Date(h.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · {h.mode === 'self-test' ? 'Self-test' : 'Benchmark'}</span>
                  <span>{Math.round(h.wpm)} wpm{h.maxPauseSec !== undefined ? ` · ${h.maxPauseSec.toFixed(1)} s` : ''}</span>
                  <span style={{ minInlineSize: 18, textAlign: 'end' }}>{ok ? '✓' : '·'}</span>
                </div>
              );
            })}
          </div>
        ) : <div class="small muted">Do a benchmark on Saturday to start the chart.</div>}
      </section>

      {past.length > 0 && (
        <section class="card stack">
          <h3 style={{ margin: 0 }}>Past sessions</h3>
          {past.slice(0, 10).map((s) => {
            const st = s.analysis as MirrorState;
            return (
              <a href={`#/tool/mirror/${s.id}`} class="row" style={{ textDecoration: 'none', color: 'inherit' }}>
                <span class="grow">{MODES[st.mode].name} · {st.topic.en}</span>
                <span class="small muted">{s.status === 'done' ? `${Math.round(wpmOf(st.rounds.at(-1)!))} wpm` : 'unfinished'}</span>
              </a>
            );
          })}
        </section>
      )}
    </>
  );
}

function SessionView({ id }: { id: string }) {
  const [s, setS] = useState<SessionRow | null | undefined>(undefined);
  useEffect(() => { db.sessions.get(id).then((r) => setS(r ?? null)); }, [id]);
  if (s === undefined) return <p class="muted">Loading…</p>;
  if (s === null) return <div class="card">This session is gone. <a href="#/tool/mirror">Start a new one</a></div>;
  const st = s.analysis as MirrorState;
  if (st.stage === 'recording') return <Rounds s={s} onChange={setS} />;
  if (st.stage === 'recorded' || st.stage === 'transcribed') return <Processing s={s} onChange={setS} />;
  return <Results s={s} onChange={setS} />;
}

/** Wake lock where the browser has it, so the screen doesn't sleep mid-round. */
function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock.request('screen').then((l) => (lock = l), () => undefined);
    return () => { lock?.release().catch(() => undefined); };
  }, [on]);
}

function Rounds({ s, onChange }: { s: SessionRow; onChange: (s: SessionRow) => void }) {
  const st = s.analysis as MirrorState;
  const i = nextRound(st);
  const round = st.rounds[i]!;
  const limit = round.limitSec ?? FREE_MAX_SEC;
  const rec = useRef<Recording | null>(null);
  const t0 = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const [recording, setRecording] = useState(false);
  const [breakLeft, setBreakLeft] = useState(i > 0 ? BREAK_SEC : 0);
  const [err, setErr] = useState('');
  const [level, setLevel] = useState(0);
  const cap = useRef<Captioning | null>(null);
  const [heard, setHeard] = useState('');
  // With no transcriber, the browser's own recogniser captions the round live so it can still be measured.
  const useCaptions = availableTranscribers(settings.value).length === 0 && canRecognise();
  useWakeLock(recording);
  useEffect(() => () => { rec.current?.cancel(); void cap.current?.stop(); }, []);
  useEffect(() => setBreakLeft(i > 0 ? BREAK_SEC : 0), [i]);
  useEffect(() => {
    if (breakLeft <= 0 || recording) return;
    // When the break runs out, the next round starts by itself (the 4-3-2 rhythm).
    const id = setTimeout(() => (breakLeft === 1 ? start() : setBreakLeft(breakLeft - 1)), 1000);
    return () => clearTimeout(id);
  }, [breakLeft, recording]);

  const stop = async (auto = false) => {
    const r = rec.current;
    rec.current = null;
    setRecording(false);
    if (!r) return;
    if (auto) chime();
    const durationSec = (Date.now() - t0.current) / 1000;
    const c = cap.current;
    cap.current = null;
    const [blob, live] = await Promise.all([r.stop(), c ? c.stop() : Promise.resolve('')]);
    setHeard('');
    onChange(await saveRound(s, i, blob, durationSec, live || undefined));
  };
  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => {
      const e = (Date.now() - t0.current) / 1000;
      setElapsed(e);
      setLevel(rec.current?.level() ?? 0);
      if (e >= limit) stop(true);
    }, 200);
    return () => clearInterval(id);
  }, [recording]);

  const start = async () => {
    setErr('');
    try {
      rec.current = await startRecording();
      if (useCaptions) cap.current = captionAll(setHeard);
      t0.current = Date.now();
      setElapsed(0);
      setBreakLeft(0);
      setRecording(true);
    } catch {
      setErr('The microphone is not available. Allow it for this site in your browser settings.');
    }
  };
  const left = limit - elapsed;
  const ios = /iPhone|iPad/.test(navigator.userAgent);

  return (
    <>
      {st.rounds.length > 1 && (
        <div style={{ display: 'flex', gap: 6 }}>
          {st.rounds.map((_, j) => (
            <div style={{ flex: 1, blockSize: 6, borderRadius: 3, background: j < i ? ACCENT : j === i ? `color-mix(in srgb, ${ACCENT} 45%, transparent)` : 'var(--line)' }} />
          ))}
        </div>
      )}
      <section class="card stack" style={{ textAlign: 'center' }}>
        <div class="small muted" style={{ fontWeight: 700 }}>
          {st.rounds.length > 1 ? `ROUND ${i + 1} OF ${st.rounds.length} · ${mmss(round.limitSec!)}` : MODES[st.mode].name.toUpperCase()}
        </div>
        <FaText as="p" class="big-fa">{st.topic.fa}</FaText>
        <div class="muted">{st.topic.en}</div>
        <div style={{ fontSize: '3.2rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: recording && left < 15 && round.limitSec ? 'var(--danger, var(--pomegranate))' : undefined }}>
          {round.limitSec ? mmss(recording ? left : limit) : mmss(elapsed)}
        </div>
        {recording && <div style={{ blockSize: 6, borderRadius: 3, background: 'var(--line)' }}><div style={{ blockSize: 6, borderRadius: 3, background: ACCENT, inlineSize: `${Math.min(100, level * 300)}%` }} /></div>}
        {!recording && breakLeft > 0 && (
          <div class="card" style={{ background: 'var(--soft)', boxShadow: 'none' }}>
            <div style={{ fontWeight: 700 }}>Breathe. Round {i + 1} in {breakLeft} s.</div>
            <div class="small muted">Same story, less time. If a word won't come, say it another way and keep going.</div>
          </div>
        )}
        {recording && useCaptions && <FaText as="p" class="small muted" style={{ minBlockSize: '1.5em' }}>{heard || '…'}</FaText>}
        {err && <div class="error-box">{err}</div>}
        {recording
          ? <button class="btn danger" onClick={() => stop()}>{round.limitSec ? 'Stop early' : 'Done'}</button>
          : <button class="btn" onClick={start}>{breakLeft > 0 ? 'Start now' : i > 0 ? `Start round ${i + 1}` : 'Start'}</button>}
        {ios && !recording && <div class="small muted">Keep the screen on: on iPhone, recording stops if the phone locks.</div>}
      </section>
      {i === 0 && !recording && <button class="btn ghost" onClick={async () => { await deleteMirror(s); go('/tool/mirror'); }}>Cancel</button>}
    </>
  );
}

function Processing({ s, onChange }: { s: SessionRow; onChange: (s: SessionRow) => void }) {
  const st = s.analysis as MirrorState;
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState<string[]>(() => st.rounds.map((r) => r.live ?? ''));
  const analyse = async (cur: SessionRow) => {
    const a = cur.analysis as MirrorState;
    if (a.stage === 'transcribed' && !a.error && settings.value.keys.anthropic) cur = await analyseStep(cur, settings.value);
    return cur;
  };
  const run = async () => {
    setBusy(true);
    let cur = s;
    if ((cur.analysis as MirrorState).stage === 'recorded') cur = await transcribeStep(cur, settings.value);
    cur = await analyse(cur);
    onChange(cur);
    setBusy(false);
  };
  const measure = async () => {
    setBusy(true);
    const cur = await analyse(await saveTypedText(s, typed, settings.value));
    onChange(cur);
    setBusy(false);
  };
  const started = useRef(false);
  useEffect(() => {
    if (!started.current && !st.error && !st.needsText) { started.current = true; run(); }
  }, []);
  const needClaude = st.stage === 'transcribed' && !settings.value.keys.anthropic;
  const asking = st.stage === 'recorded' && st.needsText && !busy;
  const missing = st.rounds.map((r, i) => (r.text === undefined ? i : -1)).filter((i) => i >= 0);

  return (
    <>
      <section class="card stack">
        <h2 style={{ margin: 0 }}>{busy ? (st.stage === 'recorded' ? 'Listening back…' : 'Finding your 3 fixes…') : asking ? 'What did you say?' : st.error ? 'Something went wrong' : needClaude ? 'Measured' : 'Ready'}</h2>
        {asking && (
          <>
            <p style={{ margin: 0 }}>Type or paste roughly what you said, mistakes and all, so Bolbol can measure it. Your recording is saved.</p>
            {missing.map((i) => (
              <label class="stack" style={{ gap: 4 }}>
                {st.rounds.length > 1 && <span class="small muted" style={{ fontWeight: 700 }}>Round {i + 1}</span>}
                <textarea dir="rtl" lang="fa" rows={4} value={typed[i] ?? ''} onInput={(e) => { const v = [...typed]; v[i] = (e.target as HTMLTextAreaElement).value; setTyped(v); }} />
              </label>
            ))}
            <button class="btn" disabled={missing.some((i) => !typed[i]?.trim())} onClick={measure}>Measure it</button>
          </>
        )}
        {st.note && !busy && <div class="banner">{st.note} <a href="#/settings/openai">Open key settings</a></div>}
        {st.error && !busy && (
          <>
            <div class="error-box">{st.error}</div>
            <button class="btn" onClick={run}>Try again</button>
          </>
        )}
        {needClaude && !busy && (
          <>
            <p style={{ margin: 0 }}>Your speed is below. The 3 fixes need your Claude key.</p>
            <a class="btn" href="#/settings/anthropic">Add your Claude key</a>
          </>
        )}
      </section>
      {st.stage === 'transcribed' && <RoundTiles st={st} />}
    </>
  );
}

/** Speed and pauses per round, with the change from the first to the last. */
function RoundTiles({ st }: { st: MirrorState }) {
  const rows: { label: string; get: (i: number) => number | undefined; fmt: (v: number) => string; higher: boolean }[] = [
    { label: 'Words a minute', get: (i) => wpmOf(st.rounds[i]!), fmt: (v) => v.toFixed(0), higher: true },
    { label: 'Pauses a minute', get: (i) => st.rounds[i]!.fluency?.pausesPerMin, fmt: (v) => v.toFixed(0), higher: false },
    { label: 'Words between pauses', get: (i) => st.rounds[i]!.fluency?.mlr, fmt: (v) => v.toFixed(1), higher: true },
    { label: 'Longest pause', get: (i) => st.rounds[i]!.fluency?.maxPauseSec, fmt: (v) => `${v.toFixed(1)} s`, higher: false },
    { label: 'English words', get: (i) => st.rounds[i]!.fluency?.english, fmt: (v) => v.toFixed(0), higher: false },
  ];
  const n = st.rounds.length;
  return (
    <section class="card stack" style={{ gap: 8 }}>
      <div class="row small muted">
        <span class="grow" />
        {st.rounds.map((r, i) => <span style={{ minInlineSize: 56, textAlign: 'end' }}>{n > 1 ? `R${i + 1}` : 'You'}{r.overTime ? '*' : ''}</span>)}
      </div>
      {rows.filter((row) => row.get(0) !== undefined).map((row) => {
        const a = row.get(0)!;
        const b = row.get(n - 1)!;
        const better = n > 1 && (row.higher ? b > a : b < a);
        return (
          <div class="row">
            <span class="grow">{row.label}</span>
            {st.rounds.map((_, i) => {
              const v = row.get(i);
              return <span style={{ minInlineSize: 56, textAlign: 'end', fontWeight: i === n - 1 ? 800 : 400, color: i === n - 1 && better ? 'var(--success, var(--pistachio-ink))' : undefined }}>{v === undefined ? '–' : row.fmt(v)}</span>;
            })}
          </div>
        );
      })}
      {st.rounds.some((r) => r.rough !== undefined) && (
        <div class="small muted">
          {st.rounds.some((r) => r.heardBy === 'browser' || r.heardBy === 'typed')
            ? 'Speed is rough (from what your browser heard or you typed) and pauses weren\'t measured. An OpenAI key measures speed properly; Azure Speech also measures pauses.'
            : 'This transcriber gave no word times, so pauses weren\'t measured. Azure Speech or the bridge measure them.'}
        </div>
      )}
    </section>
  );
}

function Results({ s, onChange }: { s: SessionRow; onChange: (s: SessionRow) => void }) {
  const st = s.analysis as MirrorState;
  const r = st.result!;
  const [saving, setSaving] = useState(false);
  const today = londonDate(s.startedAt);
  const mark = PASS_MARKS.find((m) => m.phase === phaseOn(today))!;
  const last = st.rounds.at(-1)!;
  const epm = errorsPerMin(st);
  const ok = passes(mark, { wpm: wpmOf(last), errorsPerMin: epm, maxPauseSec: last.fluency?.maxPauseSec ?? Infinity });
  const save = async (accepted: Parameters<typeof saveStep>[1]) => {
    setSaving(true);
    onChange(await saveStep(s, accepted, settings.value));
  };
  const names = (t: string) => st.redactions.reduce((x, y) => x.split(y.placeholder).join(y.original), t);

  return (
    <>
      <section class="card stack">
        <div class="small muted" style={{ fontWeight: 700 }}>{MODES[st.mode].name.toUpperCase()} · {st.topic.en}</div>
        <h2 style={{ margin: 0 }}>{Math.round(wpmOf(last))} words a minute</h2>
        {(st.mode === 'benchmark' || st.mode === 'self-test') && (
          <div class={ok ? '' : 'muted'}>{ok ? '✓ ' : ''}Phase {mark.phase} pass mark: {mark.label}{ok ? '' : ' (not yet)'}</div>
        )}
        <div class="muted"><Mixed text={r.praise} /></div>
      </section>
      <RoundTiles st={st} />

      <section class="card stack">
        <h3 style={{ margin: 0 }}>Your 3 fixes</h3>
        {r.fixes.map((f, i) => (
          <div class="stack" style={{ gap: 4 }}>
            <div style={{ fontWeight: 700 }}>{i + 1}. <Mixed text={f.what} /></div>
            <div class="small muted"><Mixed text={f.why} /></div>
            {f.examples.map((e) => (
              <div class="small">
                <FaText as="div"><del style={{ color: 'var(--danger, var(--pomegranate))' }}>{names(e.said)}</del></FaText>
                <FaText as="div">{names(e.better)}</FaText>
              </div>
            ))}
          </div>
        ))}
      </section>

      <section class="card stack">
        <h3 style={{ margin: 0 }}>How a Tehrani might say it</h3>
        <FaText as="p">{names(r.rewrite)}</FaText>
        <div class="small muted">{r.errors.length} error{r.errors.length === 1 ? '' : 's'} noted, {epm.toFixed(1)} a minute. They go to your error list.</div>
      </section>

      {st.stage === 'analysed' ? (
        <section class="card stack">
          <h3 style={{ margin: 0 }}>New cards</h3>
          <CardReview drafts={r.cards} onSave={save} saving={saving} />
        </section>
      ) : (
        <>
          <a class="btn" href="#/tool/mirror">Speak again</a>
          <button class="btn ghost" onClick={async () => { await deleteMirror(s); go('/tool/mirror'); }}>Delete this session and its recordings</button>
        </>
      )}
    </>
  );
}
