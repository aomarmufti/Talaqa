# Speech models for Talaqa

*Tested 15 December 2026.*

Talaqa needs to hear a child read Arabic aloud and mark each word green or red within about a second.
The browser's built-in recogniser was too slow and too inaccurate for that. In Safari on a Mac it caught 9 words in 55 seconds.
So we compared open models that can run on the device itself, inside the web page.

**Update, later the same day:** on the device, Moonshine was still too slow for a live demo. In a browser on a fast
server it took 0.4 s for a 1.5-second phrase and 1.1–1.9 s for a 7-second one, re-read as the child speaks, so the
newest word lagged 1–2 s behind the voice, more on a laptop or iPad. Four CPU threads didn't help (the decoder works one
token at a time), and forcing the decoder to keep the words already heard only halved the cost. So Talaqa now listens
through ElevenLabs' realtime speech-to-text first (see "How Talaqa listens"), and keeps Moonshine as the private,
offline fallback. ElevenLabs' accuracy on Talaqa's story hasn't been measured yet: that needs an API key in the test
environment, and the same benchmark as below.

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

**First choice: the cloud** (`src/lib/cloud.ts`). The microphone is streamed, 100 ms at a time, to ElevenLabs'
realtime speech-to-text (Scribe v2 Realtime, Arabic: its fastest model, about 150 ms by ElevenLabs' figures; Scribe
v3 Live is tuned for accuracy and publishes no latency). It sends back the phrase in progress as it is spoken, and
locks a phrase in after half a second of quiet. Talaqa never closes a phrase itself while the child reads. It used to
close one once it had run 3 seconds, at the next short gap between words, to get words back sooner; but closed there,
a word could be cut in two (in a replay of a recorded read, "طماطم حمراء لـ-"), and the second session below now
shows words sooner instead. A word skipped mid-phrase is marked once the reader has read two words after it. While a voice is heard, the browser underlines the next word straight
away, so the page reacts before any words come back. The browser gets single-use passes from the `listen` Edge Function;
the ElevenLabs key never leaves the server. Each caller has an hourly number of passes and checks (90 for a teacher,
45 for a child, 60 for a demo visitor, and 450 a day for all demo visitors), and each session closes after 5 minutes.
A read opens two sessions on the same microphone, the second just after the first, and so uses two
passes. The service sends its running guess about once a second, and two sessions out of step shorten the wait: in replays
of recorded reads, words read right turned green a median of 0.35 s after they were said (p90 0.75 s), against 0.5 s
(p90 1 s) with one session. Only the first session marks words red. A word either session heard right turns green
(`boostStates` in `src/app/words.ts`) and stays green, and the score counts it right (`keepGreen`, and `scoreOps` in
`supabase/functions/_shared/scoring.ts`). If the second session fails, the read carries on without it.
If the backend has no ElevenLabs key, Talaqa goes straight to the on-device listener. If the service fails before a
word is heard, Talaqa tries once more, then uses another listener for that read only, and says so. Only a refused key
or an account out of credit keeps the cloud off, for half an hour. The line above the dock says which listener hears
the read ("Talaqa heard · ElevenLabs").

**The check after the read.** When the child finishes, the recording of the read (`src/lib/take.ts`) goes to the
`listen` function's `check`, which has ElevenLabs' full model (Scribe v2, not the realtime one) hear it whole, in about
a second. The result shows once it is back (at most 8 s). A word the full model heard right is not marked wrong
(`checkedRead` in `src/app/words.ts`), and its times in the recording are used to play the word back. The live
listeners hear a few words at a time; the full model hears each word with the whole sentence around it. In a recorded
read of the market story, read without a slip, the browser's own recogniser (the last fallback) heard رَأَى سَالِمٌ as
"واسألي من" and وَخُبْزًا سَاخِنًا as "وأخذ تسخين", and marked 11 of 41 words wrong; the full model heard all 41 right.
The check only ever takes a red mark away, and not every one (`checkCanClear`). The full model writes the word it
expects: in a synthetic read of the story with five slips, it wrote السوق for الشُّوقِ, where the cloud listener wrote
الشوق (it caught the other slips: تماتما, the skipped حمراء, كتبت). So where the cloud listener heard a word as one
letter swapped for another (a dialect sound, a heavy or light letter, the dots), that mark stands; the check still
clears a word the cloud listener lost, cut off or heard garbled. A listener that hears Arabic poorly (the browser's
recogniser, the on-device model) turns words green while the child reads but never red, and the check overrules all
its marks: behind it, a letter swap the full model smooths over goes unmarked.

The service turns a line away with `rate_limited` when the account has about nine sessions open at once (measured: 8
at once all opened, at 14, 5 were refused). A read uses two, so about four children can read through the cloud at the
same moment; the others get the browser's listener for that read. Talaqa waits a moment and tries once more first.
Only a refused request (`invalid_request`, `input_error`) before a session starts is taken to mean the service won't
send word times.

**Fallback: on the device** (`src/lib/ears.ts`), with Moonshine tiny Arabic:

1. The microphone is cut into phrases wherever the reader pauses for about half a second.
2. While a phrase is being read, it is re-read about four times a second, so words light up while the child speaks.
   A misread turns red only once two reads in a row agree on it, and a skipped word is marked only when the phrase ends.
3. When the reader pauses, the phrase is read once more and locked in.
4. Everything runs in a background thread on the device, and no audio leaves it. If the model can't load or keeps
   failing, Talaqa falls back to the browser's own recogniser.

Both listeners share the microphone code in `src/lib/mic.ts`. The connected-speech rules below are in the shared scoring module, so the
server's saved score agrees with what the child saw. The original single-file prototype (`legacy/prototype.html`)
has the same listener.

The word matcher (`supabase/functions/_shared/scoring.ts`) also accepts how Arabic is actually spoken. In connected speech, the ال after a vowel is silent
(إِلَى السُّوقِ is said *ila-s-sūq*). A tanween can also run into the next word (مَعًا فِي can come out as "مع انف").

## Next step

[Moonshine Streaming tiny Arabic](https://huggingface.co/moonshine-ai/moonshine-streaming-tiny-ar) (MIT) reports
13% WER on FLEURS and transcribes as the audio arrives. Transformers.js can't run it yet, so it would need its own
ONNX runtime code. Beyond that, the real gain is a model fine-tuned on children reading Arabic, scored letter by letter.
