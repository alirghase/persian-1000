# Bolbol bridge (optional)

Free, private Persian speech-to-text on your own Mac. It runs a Persian fine-tune of Whisper
large-v3-turbo ([givia/whisper-large-v3-turbo-persian](https://huggingface.co/givia/whisper-large-v3-turbo-persian),
as the CTranslate2 int8 build [MohammadBeigi/faster-whisper-large-v3-turbo-persian-int8](https://huggingface.co/MohammadBeigi/faster-whisper-large-v3-turbo-persian-int8))
with [faster-whisper](https://github.com/SYSTRAN/faster-whisper). About 0.8 GB on disk and 1.5 GB of memory, so it fits an 8 GB Mac.

## Start it (one step)

Open Terminal and paste:

```bash
curl -fsSL https://raw.githubusercontent.com/alirghase/bolbol/main/lab/bridge/start.sh | sh
```

- It installs [uv](https://docs.astral.sh/uv/) the first time if you don't have it, then runs the bridge straight from GitHub. The first run downloads the model to `~/.cache/bolbol/` (a few minutes); after that it starts in seconds.
- Leave the window open. Bolbol on this Mac (browser or Mac app) finds it within a minute, pairs by itself and uses it first. Close the window or press Ctrl-C to stop; Bolbol falls back to OpenAI, Azure or the browser.
- From a checkout instead: `cd lab/bridge && uv run bolbol-bridge`.

## How it stays private

- Listens on `127.0.0.1` only and refuses any other `Host` header, so a website can't reach it through a rebinding DNS name.
- `GET /pair` hands the pairing code only to Bolbol's own origin (browsers set `Origin` and pages can't change it). Every other call needs that code, so other websites can't use the bridge.
- Audio never leaves the Mac.

## Options

- `BOLBOL_MODEL=large-v3` (or any faster-whisper model or Hugging Face CTranslate2 repo) to try another model; `BOLBOL_PORT` to change the port.
- Tests: `uv run --with pytest --with httpx pytest` (no model download).

**Clip Miner links.** Paste a podcast episode's audio link into Clip Miner; if the podcast host blocks browsers from downloading it, Bolbol asks the bridge (`GET /fetch?url=…`), which downloads it and hands it straight back. Nothing is kept on the computer; the file is stored only in the browser on your device.
