# Speech: recording, transcription, voices (`src/core/speech/`)

Claude's API takes text and images, not audio, so speech goes through a separate transcription step. Transcription quality on **fast, colloquial, accented Persian** is the biggest technical risk in the whole Bolbol. Phase 0 starts with a bake-off (below) before any tool depends on one provider.

## Recording — `recorder.ts`

- `MediaRecorder` with `audio/webm;codecs=opus` (Chrome, Android) or `audio/mp4` (Safari/iOS). Mono, 48 kHz, ~32 kbps.
- Saved in chunks to OPFS every 10 s, so a crash or iOS backgrounding loses at most 10 s. A 30-minute call is ≈ 7 MB.
- UI component `<Recorder>`: big button, elapsed time, live level meter (AnalyserNode), pause/resume, "mark moment" button (stores a timestamp the learner wants to revisit; Debrief shows these first).
- iOS: recording stops when the screen locks in Safari PWAs. For friend calls on the phone, the recommended path is to record the call with another app (or the friend's laptop) and **upload** the file. Upload accepts m4a, mp3, wav, webm, ogg, opus.
- Wake Lock API keeps the screen on during in-app recording where supported.

## Transcription — `transcribe.ts`

One interface, three providers. Settings picks the default; each tool can request capabilities.

```ts
interface Transcriber {
  id: 'bridge' | 'azure' | 'openai';
  caps: { words: boolean; diarise: boolean; maxMinutes: number; browserDirect: boolean };
  transcribe(audio: AudioRef, opts: { diarise?: boolean; words?: boolean; speakers?: number;
             hint?: string /* names, topic words, ≤ 200 chars */ }): Promise<Transcript>;
}
```

| Provider | How | Word timestamps | Speaker separation | Cost | Notes |
|---|---|---|---|---|---|
| **bridge** (local) | `bridge/` FastAPI on the learner's Mac: `faster-whisper` with a Persian fine-tune (start with `whisper-large-v3`, then try fine-tunes such as `vhdm/whisper-large-fa-v1`), CTranslate2 int8 | Yes (`word_timestamps=True`) | Optional `pyannote` diarisation (needs a free Hugging Face token) | Free | Best for long friend sessions at home. Not available on the phone away from the Mac |
| **azure** | Azure Speech fast transcription REST (`/speechtotext/transcriptions:transcribe`), locale `fa-IR` | Yes (`offsetMilliseconds`, `durationMilliseconds` per word) | Yes (mono audio) | Free tier 5 audio hours/month, then pay as you go | Confirm `fa-IR` support for fast transcription and browser CORS in the bake-off; if CORS fails, route through the bridge or the optional Worker |
| **openai** | `gpt-transcribe` (current recommended model) | Not offered by current models (`whisper-1` had it but shuts down on 26 Feb 2027) | No (the diarise model is also deprecated) | Per-minute pricing; check at build time | Simple fallback for short clips where words aren't needed (Daftar voice entries, Sara turns) |

Tools declare what they need, and the router picks the best available provider:

| Tool | Needs |
|---|---|
| Debrief | diarise + words preferred; text-only acceptable (Claude infers turns, see below) |
| Fluency Mirror, Shadow Coach | words (required for pause metrics) |
| Clip Miner | words (segmenting) |
| Sara Voice | fast, short utterances; words not needed |

### Speaker separation fallbacks

When no diarisation is available:
1. **Two-track recording**: if the learner records the call with each side on a separate channel (some call recorders do), split channels.
2. **Voice enrolment**: (bridge only) 20-second sample of the learner's voice, compared by embedding.
3. **Claude turn inference**: send the undiarised transcript to the `extract` route; it splits it into turns and labels "learner" vs "partner" using content cues (the learner makes heritage-speaker errors; the friend recasts). Shown with a "check speaker labels" step where the learner taps to fix wrong ones.

### Transcript cleanup

ASR for Persian tends to write formal spellings for colloquial speech (می‌روم for what was said as می‌رم) and mangles English words. Cleanup is a separate `extract` call with **two different rules**:

- **Partner / native audio** (friend, podcasts, clips): rewrite into colloquial spelling that matches what was said (Persian 1000 BRIEF style), fix obvious ASR mistakes, mark uncertain words with `[?]`.
- **Learner audio**: fix spelling only. **Do not fix grammar, word choice, endings or word order**, even if wrong: those are exactly the errors the tools must find. Mark English words in Latin script. If ASR "corrected" a form (e.g. the learner said «من می‌ره» and ASR wrote «من می‌روم»), word-level confidence and Finglish of the audio can't be recovered, so the cleanup prompt flags low-confidence learner words instead of guessing.

The raw and clean versions are both stored. Metrics use word timestamps from the raw ASR, mapped to clean tokens by alignment.

### The bake-off (Phase 0, ticket P0-6)

Before building Debrief:

1. Record 5 test clips: 2× learner monologue (2 min), 1× learner + friend chat (5 min), 1× Majid lesson excerpt, 1× fast podcast (Persian podcasts the learner already listens to).
2. Friend writes a reference transcript for each (or corrects a draft).
3. Run each provider; compute WER on clean text (`fa.key` tokens), diarisation accuracy (share of words with the right speaker), and how often learner errors survive transcription (count of the learner's errors in the reference that appear verbatim in the ASR output).
4. Record results in `docs/decisions.md` (D-05) and set the defaults. Re-run when a provider ships a new model.

## Text-to-speech — `tts.ts`

- **Azure neural voices**: `fa-IR-DilaraNeural` (female) and `fa-IR-FaridNeural` (male). Called with SSML via the Speech REST endpoint (or the Speech JS SDK), key and region from Settings.
- Free tier: 0.5 M characters per month. At ~40 characters a phrase, that's ~12,000 phrase renders a month; with caching, enough for one learner.
- **Cache**: every render is stored in `ttsCache` keyed by `sha256(voice|rate|ssml)`. Pre-render: when a card is created, render its `fa` in the background (rate-limited).
- **Rate control**: 0.8×, 1.0× and 1.2× (SSML `prosody rate`), for slow listening and shadowing.
- **Tehrani text in, natural Tehrani speech out**: feed the spoken spelling (می‌رم). Test that the voices read colloquial spelling naturally; if a form is misread, `tts/lexicon.json` maps it to an SSML `<phoneme>` or alternative spelling.
- Dialogues (Graded Listening): one SSML document with `<voice>` per turn, 300 ms breaks between turns.
- **Fallback**: `speechSynthesis` with any `fa-*` voice (as Persian 1000 does). If none exists, the play button is hidden and the card shows "no Persian voice on this device; add an Azure key in Settings".

## Optional local bridge — `bridge/`

A small Python service the learner can run on their laptop, for free long-form transcription and downloads the browser can't do.

```
POST /transcribe          multipart audio, opts → Transcript JSON (faster-whisper, optional pyannote)
POST /fetch-audio         {url} → audio file (only for URLs the learner pastes; stored locally, never re-hosted)
GET  /health              → {models, gpu, version}
```

- Listens on `127.0.0.1:8765` only; CORS allows Bolbol's origin and `localhost:5173`.
- Pairing (D-42): Bolbol pairs by itself. On a computer it probes `GET /pair` every minute; the bridge hands its code only to Bolbol's origin, and refuses Host headers other than 127.0.0.1/localhost. While it answers it is the first transcriber (`availableTranscribers`); when it stops, tools fall back silently. The first pairing sets this device's transcriber to `bridge` (device-only setting).
- Default model: `MohammadBeigi/faster-whisper-large-v3-turbo-persian-int8` (givia's Persian turbo fine-tune, CT2 int8, ~0.8 GB, reports 8.8% WER on FLEURS fa). One-step start: `lab/bridge/start.sh` via curl, which runs the bridge with `uvx` from GitHub.
- `uv run` with a lockfile; model downloads cached in `~/.cache/bolbol/`.
- Runs on Apple Silicon CPU at roughly real-time for large-v3 int8; a 25-minute session ≈ 10–25 min. Show progress via polling `/jobs/<id>`.

## Key test (Settings)

The Azure Test key button calls the free token endpoint (`/sts/v1.0/issueToken`) to check key and region, then sends one second of quiet WAV made on the device to fast transcription, the same call Speaking and Debrief use. That catches a wrong region, a region without fast transcription, a pricing tier without it, and a browser (CORS) block before the first real recording. A 400 about the audio itself counts as a pass. When Azure passes and there's no OpenAI key, it becomes the default transcriber. The OpenAI test lists models (free).
