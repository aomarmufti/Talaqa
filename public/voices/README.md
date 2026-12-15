# Recorded voices for the reading buddies

Talaqa's reading buddies (Salma, Omar and Ms Huda) can speak in a recorded human voice instead of the
device's voice. The plan is an adult voice actor who performs child voices, as Arabic cartoon dubbing does.
No child is recorded.

**For now,** Salma's quiz lines (her hello, the questions, answers, evidence sentences and praise) are
recorded in Hala's designed ElevenLabs voice, so the demo is in one voice from start to end:
`node scripts/hala-voice.ts buddy salma`. A voice actor's files with the same names replace them.

## Casting brief (to send to voice actors)

- **The job:** read short children's stories and quiz questions in Modern Standard Arabic (Fusha), in the voice
  of an 8 to 9 year old classmate. There are two characters: Salma, a girl, and Omar, a boy. One actor can do both,
  or hire two. Ms Huda, a warm teacher, is optional.
- **The script:** [SCRIPT.md](SCRIPT.md). It has about 270 lines, mostly short. About 150 of them are single words. It's
  fully vowelled (tashkeel), and the actor reads every vowel and case ending as written.
- **Style:** a bright, friendly classmate, not a cartoon. Read clearly and a little slower than conversation,
  because children follow the words on screen as the voice reads.
- **Ask for a test first:** lines `market-p01` to `market-p03` and `market-q1` in both voices, before booking the whole script.
- **Delivery:** one file per line, named with its file name from the script (`market-p01.mp3`), mono, 44.1 kHz or
  48 kHz, MP3 or WAV. Trim the silence to about half a second at each end, with no music or effects.

## Rights to agree in writing

Ask for these in the contract. This is a checklist to discuss, not legal advice:
- Use of the recordings in the Talaqa app, its demos and its marketing, worldwide, with no time limit.
- **Permission to make an AI voice from the recordings** to read new stories. Say this explicitly. Many actors
  refuse it or charge more for it. Add whether the voice may be used beyond Talaqa.
- How the actor is credited, and whether they can withdraw that permission later.

## Adding the recordings

1. Put the files in `public/voices/salma/`, `public/voices/omar/` or `public/voices/huda/`.
2. List them for the app:

   ```bash
   node tools/voice-lines.mjs --manifest salma
   ```

   It reports any file names that don't match a line, and how many lines are still unrecorded.
   Each clip is listed with the text it was recorded from.
3. Run the app (`npm run dev`) and open the demo at http://localhost:5173/app/#/demo. Pick the buddy on the home
   screen. The build copies `public/voices/` to the site, so the recordings go live with the next deploy.

Any line without a recording is still read by the device's voice, so a partial set works too. "Listen first"
uses recordings only when every phrase of the story has one, so the voice doesn't change halfway through.
Stories a class adds, or writes with Claude, aren't in the script: the device's voice reads those.

The old prototype (`legacy/prototype.html`) plays the same recordings where its text matches. Serve the
repository (`python3 -m http.server 8000`) and open http://localhost:8000/legacy/prototype.html.

## When the stories change

Run `node tools/voice-lines.mjs` after changing the library stories (`supabase/migrations`), their questions
(`src/lib/library-quiz.json`) or what the buddies say (`src/lib/buddies.ts`). It rewrites `lines.json` and
`SCRIPT.md`. New or changed lines need recording. A clip whose line changed stops playing, and the
device voice reads that line, so the app never plays audio that no longer matches the page. Running `--manifest`
again names the clips to re-record.
