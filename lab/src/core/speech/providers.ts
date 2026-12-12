import type { Settings } from '../db/settings';
import { TranscribeError, type Transcriber, type TranscribeOpts, type Transcript, type TranscriberId } from './types';
import { normalise } from '../fa/normalise';
import { bridgeOnline } from './bridge';

/** OpenAI's current recommended speech-to-text model (whisper-1 and gpt-4o-*-transcribe shut down 26 Feb 2027). */
export const OPENAI_STT_MODEL = 'gpt-transcribe';
/** Azure Speech to text REST API version for fast transcription. */
export const AZURE_API_VERSION = '2025-10-15';

function fileName(audio: Blob): string {
  const ext = audio.type.includes('mp4') || audio.type.includes('m4a') ? 'm4a'
    : audio.type.includes('mpeg') ? 'mp3' : audio.type.includes('wav') ? 'wav' : audio.type.includes('ogg') ? 'ogg' : 'webm';
  return audio instanceof File ? audio.name : `audio.${ext}`;
}

async function post(id: TranscriberId, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new TranscribeError(id, 'network', 'Could not reach the service. Check your connection; if you are online, the service may block requests from browsers.');
  }
  if (res.status === 401 || res.status === 403) throw new TranscribeError(id, 'key', 'The key was refused. Check it in Settings.');
  if (res.status === 413) throw new TranscribeError(id, 'too-big', 'The file is too big for this service.');
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new TranscribeError(id, res.status === 400 ? 'unsupported' : 'other', `The service said ${res.status}: ${body.slice(0, 200)}`);
  }
  return res;
}

export function openaiTranscriber(key: string, model = OPENAI_STT_MODEL): Transcriber {
  return {
    id: 'openai',
    label: `OpenAI ${model}`,
    caps: { words: false, diarise: false, maxMb: 25 },
    async transcribe(audio, opts: TranscribeOpts = {}) {
      if (audio.size > 25 * 1024 * 1024) throw new TranscribeError('openai', 'too-big', 'OpenAI takes files up to 25 MB. Trim the recording or use Azure or the bridge.');
      const form = new FormData();
      form.append('file', audio, fileName(audio));
      form.append('model', model);
      form.append('language', 'fa');
      form.append('response_format', 'json');
      if (opts.hint) form.append('prompt', opts.hint.slice(0, 200));
      const res = await post('openai', 'https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: opts.signal,
      });
      const data = (await res.json()) as { text?: string };
      const text = normalise(data.text ?? '');
      return { provider: 'openai', model, text, segments: [{ text }] } satisfies Transcript;
    },
  };
}

interface AzurePhrase {
  offsetMilliseconds: number; durationMilliseconds: number; text: string; speaker?: number; confidence?: number;
  words?: { text: string; offsetMilliseconds: number; durationMilliseconds: number }[];
}

export function azureTranscriber(key: string, region: string): Transcriber {
  return {
    id: 'azure',
    label: 'Azure fast transcription (fa-IR)',
    caps: { words: true, diarise: true, maxMb: 300 },
    async transcribe(audio, opts: TranscribeOpts = {}) {
      const definition: Record<string, unknown> = { locales: ['fa-IR'] };
      if (opts.diarise) definition.diarization = { enabled: true, maxSpeakers: opts.speakers ?? 2 };
      const form = new FormData();
      form.append('audio', audio, fileName(audio));
      form.append('definition', JSON.stringify(definition));
      const url = `https://${region}.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=${AZURE_API_VERSION}`;
      const res = await post('azure', url, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': key }, body: form, signal: opts.signal });
      const data = (await res.json()) as { durationMilliseconds?: number; combinedPhrases?: { text: string }[]; phrases?: AzurePhrase[] };
      const segments = (data.phrases ?? []).map((p) => ({
        start: p.offsetMilliseconds / 1000,
        end: (p.offsetMilliseconds + p.durationMilliseconds) / 1000,
        speaker: p.speaker === undefined ? undefined : `S${p.speaker}`,
        text: normalise(p.text),
        words: p.words?.map((w) => ({ w: normalise(w.text), start: w.offsetMilliseconds / 1000, end: (w.offsetMilliseconds + w.durationMilliseconds) / 1000 })),
      }));
      const text = normalise(data.combinedPhrases?.map((c) => c.text).join('\n') ?? segments.map((s) => s.text).join(' '));
      return { provider: 'azure', model: `fast-transcription ${AZURE_API_VERSION}`, text, segments, durationSec: data.durationMilliseconds ? data.durationMilliseconds / 1000 : undefined };
    },
  };
}

/** The optional local bridge (lab/bridge/): faster-whisper on the learner's computer. */
export function bridgeTranscriber(baseUrl: string, token?: string): Transcriber {
  return {
    id: 'bridge',
    label: 'Persian Whisper on this Mac (free)',
    caps: { words: true, diarise: false, maxMb: 1000 },
    async transcribe(audio, opts: TranscribeOpts = {}) {
      const form = new FormData();
      form.append('audio', audio, fileName(audio));
      if (opts.hint) form.append('hint', opts.hint.slice(0, 200));
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await post('bridge', `${baseUrl.replace(/\/$/, '')}/transcribe`, { method: 'POST', headers, body: form, signal: opts.signal });
      const data = (await res.json()) as Transcript;
      return { ...data, provider: 'bridge', text: normalise(data.text), segments: data.segments.map((s) => ({ ...s, text: normalise(s.text) })) };
    },
  };
}

/**
 * Providers ready right now. The local bridge comes first while it answers (free, private, a Persian
 * fine-tune) and drops out when it stops, so tools fall back to OpenAI, Azure or the browser.
 */
export function availableTranscribers(s: Settings, online = bridgeOnline()): Transcriber[] {
  const out: Transcriber[] = [];
  if (online && s.bridgeUrl && s.bridgeToken) out.push(bridgeTranscriber(s.bridgeUrl, s.bridgeToken));
  if (s.keys.openai) out.push(openaiTranscriber(s.keys.openai));
  if (s.keys.azureSpeech?.key) out.push(azureTranscriber(s.keys.azureSpeech.key, s.keys.azureSpeech.region || 'uksouth'));
  return out;
}
