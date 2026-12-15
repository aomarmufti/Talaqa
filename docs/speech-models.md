# Speech models for Talaqa

*Tested 15 December 2026.*

Talaqa needs to hear a child read Arabic aloud and mark each word green or red within about a second.
The browser's built-in recogniser was too slow and too inaccurate for that. In Safari on a Mac it caught 9 words in 55 seconds.
So we compared open models that can run on the device itself, inside the web page.

## What we tested

Every model ran the way Talaqa would run it, through Transformers.js with quantised ONNX weights on one CPU core.
Each model was tested in two ways:

- **FLEURS (Arabic):** 40 sentences of Standard Arabic read aloud by adults (Google's dataset). We count the share of
  words it gets wrong (WER), after Talaqa's own spelling normalisation (vowel marks, hamza seats, ة/ه).
- **The market story (في السوق):** the 41-word story, synthesised with an open Arabic voice (Piper `ar_JO-kareem`),
  split at pauses the way Talaqa splits a reading, and scored with Talaqa's own word matcher. It was read twice:
  once correctly, and once with four typical slips (ذهب→دهب, صباح→سباح, الخضار→الخدار, سنعود→سعيد).

| Model | Download | FLEURS: words wrong | Clean story: words green | Slip read: false reds | Time per phrase |
|---|---:|---:|---:|---:|---:|
| Tarteel `whisper-base-ar-quran` (ONNX copy, *Basira*) | 101 MB | 88% | 19 / 41 | 20 | 1.3 s |
| OpenAI Whisper tiny | 40 MB | 75% | 17 / 41 | 23 | 0.8 s |
| OpenAI Whisper base | 75 MB | 56% | 25 / 41 | 17 | 1.1 s |
| OpenAI Whisper small | 240 MB | 34% | 34 / 41 | 4 | 4.1 s |
| **Moonshine tiny Arabic** (what Talaqa uses) | **31 MB** | 38% | **40 / 41** | **4** | 1.5 s |

Times per phrase are rough. Some runs overlapped, and the phrases here are whole sentences, which are longer than a
child's usual chunks. In the live page, each in-progress read took 0.8 s on average.

## Tarteel

Tarteel has published two models, [whisper-base-ar-quran](https://huggingface.co/tarteel-ai/whisper-base-ar-quran)
and [whisper-tiny-ar-quran](https://huggingface.co/tarteel-ai/whisper-tiny-ar-quran). Both are under Apache-2.0 and
date from December 2022. Tarteel's own model card now says:

> This model is old and archived. It is *not* the model used in the Tarteel app. We do not recommend using this
> model for any application development or other use cases.

The model inside the Tarteel app is not public. The published one was trained only on Quran recitation, so it turns
everyday words into Quranic-sounding ones: it heard منطقياً and wrote لِكْمُلْتُقْيَةً. It came last in both tests.

## Why Moonshine tiny Arabic

- **Accuracy:** it marked 40 of the story's 41 words green on a clean read, and it caught 3 of the 4 slips. It missed
  ذهب→دهب: like every model we tried, it tends to "correct" a misread into the real word.
- **Size:** 31 MB (4-bit encoder, 8-bit decoder), small enough for a web page on an iPad.
- **Speed:** its work grows with the length of the clip, so Talaqa can re-read the phrase in progress several times a
  second. Whisper always pads to 30 seconds.
- **Bonus:** it writes vowel marks, which could later be used to check harakat.
- **License:** the Moonshine Community License ("other" on Hugging Face). Check its terms before any commercial use.

## How Talaqa listens

1. The microphone is cut into phrases wherever the reader pauses for about half a second.
2. While a phrase is being read, it is re-read about four times a second, so words light up while the child speaks.
   A misread turns red only once two reads in a row agree on it, and a skipped word is marked only when the phrase ends.
3. When the reader pauses, the phrase is read once more and locked in.
4. Everything runs in a background thread on the device, and no audio leaves it. If the model can't load or keeps
   failing, Talaqa falls back to the browser's own recogniser.

The code is in `src/lib/ears.ts`. The connected-speech rules below are in the shared scoring module, so the
server's saved score agrees with what the child saw. The original single-file prototype (`legacy/prototype.html`)
has the same listener.

The word matcher (`supabase/functions/_shared/scoring.ts`) also accepts how Arabic is actually spoken. In connected speech, the ال after a vowel is silent
(إِلَى السُّوقِ is said *ila-s-sūq*). A tanween can also run into the next word (مَعًا فِي can come out as "مع انف").

## Next step

[Moonshine Streaming tiny Arabic](https://huggingface.co/moonshine-ai/moonshine-streaming-tiny-ar) (MIT) reports
13% WER on FLEURS and transcribes as the audio arrives. Transformers.js can't run it yet, so it would need its own
ONNX runtime code. Beyond that, the real gain is a model fine-tuned on children reading Arabic, scored letter by letter.
