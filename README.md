# Talaqa طَلاقة: an AI Arabic reading buddy

Talaqa helps children and young people read Arabic better, and feel more confident doing it.
A reader reads a vowelled Arabic story aloud. Talaqa follows along word by word, sorts each slip
into an Arabic-specific reason (dialect, heavy/light letters, dots, long vowels, endings), and
tells the teacher who needs what tomorrow. After reading, the reader's reading buddy asks a few
multiple-choice questions to check the story was understood. Teachers write their own stories in
Talaqa; Claude is an optional helper that can polish a draft or write one from scratch, and every
story Claude touches is checked by a person before a child sees it.

- **`/`**: the landing page (the original pitch, now public).
- **`/app/#/demo`**: Hala's scripted read. It works without an account and saves nothing.
- **`/app/#/join`**: children sign in with a class code, then tap their name and type a 4-digit PIN.
- **`/app/#/signin`**: teachers sign in to their classes, students, library and settings.

## Architecture

| Part | What it is |
|---|---|
| Frontend | Vite + TypeScript, no framework. Two pages: `index.html` (landing) and `app/index.html` (app, hash router). Static files only. |
| Hosting | GitHub Pages, deployed by `.github/workflows/pages.yml` on every push to `main`. |
| Database and auth | Supabase Postgres with row level security. Teachers use Supabase Auth (email and password). Children have no accounts and no email. |
| Server code | Two Supabase Edge Functions (Deno): `student` (class code, PIN sign-in, the child's shelf, scoring and saving reads) and `write-story` (Claude, optional: polishes a teacher's draft or drafts a story). |
| Claude | `write-story` calls the Anthropic API from the server with structured JSON output. The API key never reaches the browser. |

```
src/
  landing/        landing page
  app/            router (main.ts), reader, teacher views, join, auth, privacy
  lib/            api client, i18n, speech, Hala's recorded voice, shared content and icons
  styles/
supabase/
  migrations/     schema, RLS policies, triggers, library stories
  functions/      student, write-story, listen, _shared (scoring.ts and quiz.ts are shared with the browser)
public/voices/    recording script, casting brief and recordings for the reading buddies (README.md there)
tests/            scoring and quiz unit tests, database and RLS tests
legacy/           the original single-file prototype, kept for reference
tools/            voice-lines.mjs writes the recording script from the app's own text
```

### How a read is scored and stored
1. The microphone is streamed to ElevenLabs' realtime speech-to-text (Scribe v2 Realtime, its fastest), which sends the
   words back as they are spoken (`src/lib/cloud.ts`). While the child's voice is heard, the next word is
   underlined at once, before the words come back. The browser never holds the ElevenLabs key: the
   `listen` function hands it single-use passes, and holds each caller to an hourly number.
   Each read opens **two** sessions on the same microphone, the second started just
   after the first. ElevenLabs sends its running guess about once a second, so with two sessions a
   word read right turns green sooner (in replays of recorded reads, a median of about 0.35 s after
   it is said, against 0.5 s with one). Only the first session marks words red, but a word either
   session heard right is green, and stays green (see step 2). A read uses two passes and a check
   (step 3), so it costs about three times one read's listening time. If ElevenLabs fails before a word
   is heard, Talaqa tries once more, then uses another listener for that read only. The line under the
   passage says which listener hears the read.
   Where that isn't set up or fails, an open Arabic speech model (Moonshine tiny Arabic, about 31 MB)
   listens **on the device** instead (`src/lib/ears.ts`). It is slower, but no audio leaves the device.
   If that can't load either, the browser's own recogniser is used. See
   [docs/speech-models.md](docs/speech-models.md) for how they compare.
2. The browser scores the transcript live, so the words light up as the child reads. A word read right
   turns green as soon as it is heard. A word turns red only once the listener has settled on it, or
   has heard it the same way twice and the child has read on past it right: the newest words are often
   misheard for a moment. A word once shown green stays green and counts as right, even if a listener
   later hears it differently. The browser's recogniser and the on-device model hear Arabic poorly, so
   with them words turn green but never red while the child reads. The scorer accepts the ways a recogniser spells a word read right (the
   tanween as ن, a vowel written long, as when a child reads slowly (جديه for جَدِّهِ), hamza spellings, a word heard in two pieces or two words
   run together) and ignores its sound tags and stray English, so only real slips are marked.
3. When the child finishes, the recording of the read is checked before the result shows: the `listen`
   function has ElevenLabs' full model (Scribe v2) hear it whole, in about a second, and a word it heard
   right is not marked wrong. In a recorded read without a slip, the browser's recogniser marked 11 of
   41 words wrong; the full model heard all 41 right. The check only takes red marks away. It writes the
   word it expects, though (it wrote السوق for الشُّوقِ read aloud), so a letter swap the cloud listener
   heard (a dialect sound, a heavy or light letter, the dots) stays marked. Behind a weaker listener, such
   a slip can go unmarked. See
   [docs/speech-models.md](docs/speech-models.md).
4. The transcript and the list of words heard right go to the `student`
   function. That function scores it again with the same module (`supabase/functions/_shared/scoring.ts`), and the server's result
   is what gets saved. Children can't write to the database directly.
5. Teachers can mark any slip as "Not a mistake". A database trigger recomputes accuracy and words
   a minute. Teachers can change only those marks, never the transcript or the timing.

### Questions after reading
- Each story can have up to four multiple-choice questions (`passages.quiz`). Each one is either
  "find it in the story" or "think about it", and keeps the words of the story that prove the answer,
  so the child sees that sentence highlighted after answering. The library's questions are in
  `src/lib/library-quiz.json` and in a migration; a test checks the two match.
- A child gets two tries per question. Only the first counts. When a read is saved, it keeps a copy of
  the questions; the `student` function then records the child's answers once
  (`supabase/functions/_shared/quiz.ts` checks them), and a trigger counts the right ones.
- Teachers see each child's answers in the reader drawer, with a line for the message home. They can
  correct or add questions when they review a story. **Write with Claude** writes three questions with
  each story.

### Recordings of a read
- After a live read, the result page offers **Hear yourself read**: the child plays back their own
  reading, or the story read the right way, with each word lighting up as it is said. Tapping a word
  plays how the child said it, then the right way, so a child (or a teacher at their side) can check
  what Talaqa heard. Each word's start and end come from the check (step 3 above), else from the cloud
  listener, else from when the word appeared on screen. It is recorded on the device (`src/lib/take.ts`) from the same microphone stream the
  listener uses, kept in the page's memory and dropped when the child leaves the result. For the
  check it is sent once to the `listen` function, which passes it to ElevenLabs and keeps nothing.
- **Send to my teacher** appears only in a class whose teacher has switched recordings on
  (**Settings → Recordings of reads**, off by default, kept for 7, 30 or 90 days). The `student`
  function hands the browser a one-time upload link into the private `recordings` storage bucket, then
  checks the file and dates it. No browser role can reach the bucket: the class's teacher plays a
  recording through a ten-minute link from the same function, and can delete it from the reader drawer.
- Recordings are deleted when their date passes, and with their read, child or class: a daily database
  job (`pg_cron`) asks the `student` function to `sweep`, which also runs whenever a recording is sent
  or played. The job needs the project's URL in Vault (setup step 6).
- With the browser's recogniser, the take opens a second microphone stream. Where the recogniser and a
  recording can't share the microphone (a read with no words heard, or the recogniser losing the
  microphone), the device stops recording with it for a day. Without a recording there is no
  **Hear yourself read** and no check.

### Reading buddies
- The child picks who reads to them and asks the questions: Salma or Omar (classmates) or Ms Huda
  (a teacher). The choice is kept on the device.
- On the device, a classmate's voice is the device's adult Arabic voice with the pitch raised.
- Recordings by a voice actor play instead where they exist: see `public/voices/README.md`.
  Children's voices are never used for the buddies.
- Until a buddy has recordings of a whole story, Salma and Ms Huda read it in Hala's recorded voice
  (below) where there is one, so a woman's voice reads it with each word lighting up as it is said.
  Ms Huda also uses Salma's recorded quiz lines (also in Hala's voice) and has her own hello; on the
  device she uses a woman's voice, never the device's default voice, which is often a man's.

### Hala's voice
Hala, the demo reader, also reads stories aloud ("Listen first") and says a word when a child taps it.
Her voice is a new, designed ElevenLabs voice: a bright young woman reading careful Fusha, light
(around 240 Hz) and unhurried, with small pauses between phrases. It is not a copy of anyone's voice.
ElevenLabs doesn't design children's voices, so Hala sounds like a friendly older reader.

Every word in the demo is in her voice: the stories, her demo reads (she reads every word right, so
her demo read is the story's own recording), and the
practice words on the "Sounds to polish" cards (from `src/lib/pairs.ts`). Hala's audio starts inside
the tap that asks for it, because Safari blocks sound that starts later. For a story she recorded
there is no fallback to another voice: if the browser still blocks her, the page asks for a tap.

The recordings are static files in `public/voice/hala/` (an MP3 per story plus `manifest.json`, which
says when each word starts and ends). Each recording is found by the story's text, so library stories
get Hala's voice in class too. Anything without a recording, such as a story a teacher wrote, uses the
device's own Arabic voice, as before.

To make or remake them you need Node 22.18 or later (it runs the TypeScript directly) and an
ElevenLabs API key with the **Text to Speech** and **Voices** permissions. Designing the voice through
the API also needs **Voice Generation** and a paid ElevenLabs plan. On the free plan, design her on
elevenlabs.io (Voices → Voice Design, with the description in `scripts/hala-voice.ts`), save her as
"Hala", and run `use Hala` instead of `design` and `create`:
```bash
export ELEVENLABS_API_KEY=...            # Node's fetch also needs NODE_USE_ENV_PROXY=1 behind a proxy
node scripts/hala-voice.ts design        # three previews in voice-previews/; listen to them
node scripts/hala-voice.ts create <generated_voice_id>
node scripts/hala-voice.ts use Hala        # or this, for a voice designed on the website
node scripts/hala-voice.ts render        # records the demo and library stories; commit public/voice/hala/
```
Run `render` again after changing a demo or library story: it records only what changed and removes the rest.

The demo slips (`sim` in `src/app/demo-data.ts`) must be ones the voice really says. ElevenLabs smooths
small sound changes back into the real word: it reads دَهَبَ as ذَهَبَ, سَبَاحَ as صَبَاحَ and قِتَّةٌ as
قِطَّةٌ, so those slips were marked red but never heard. The demo now uses slips that stay audible:
look-alike letters (الْجَلِيبَ, الْحُضَارَ, يَجْرُسُ, كَبِيرًا), guessed words (سَعِيدٌ, لُبْنَانَ, سَاعَاتٍ),
a skipped word, repeats and self-corrections. To check a new slip, cut the word out of the recording
(its times are in the manifest) and run it through ElevenLabs speech-to-text on its own: in a whole
sentence the transcriber corrects small slips too.

### Children's sign-in
- Each class has an 8-character code.
- Each child has a 4-digit PIN chosen at random, which the teacher can change.
- After 5 wrong PINs in 15 minutes, sign-in for that child pauses.
- A successful sign-in gives the device a random session token. Only its SHA-256 hash is stored.
- **Student mode** on the teacher's own device gives a 12-hour session for one child, with no PIN.

## Set it up

You need a Supabase project, an Anthropic API key and this GitHub repository.

### 1. Supabase

**Quickest: let GitHub Actions do it.** This works with a project in any Supabase account.
1. Create a project in the Supabase dashboard, preferably in an EU region. Note the database password.
2. In this repo, open **Settings → Secrets and variables → Actions** and add:
   - the variable `SUPABASE_PROJECT_REF` (the `<ref>` in `https://<ref>.supabase.co`);
   - the secret `SUPABASE_ACCESS_TOKEN`, from supabase.com → Account → Access tokens;
   - the secret `SUPABASE_DB_PASSWORD`;
   - the secret `ANTHROPIC_API_KEY`, for **Polish with Claude** and **Draft with Claude**. Without it, teachers still write and add their own stories.
3. Run **Actions → Deploy Supabase backend → Run workflow**. It also runs by itself when
   `supabase/` changes on `main`. It applies the migrations, deploys both functions, sets the
   Anthropic key and sets the auth Site URL to the GitHub Pages app.

**Or do it by hand:**
1. Create a project, preferably in an EU region.
2. Apply the migrations, in either of these ways:
   - paste each file from `supabase/migrations/` into the SQL editor, in name order; or
   - use the CLI:
     ```bash
     supabase link --project-ref <your-project-ref>
     ```
     ```bash
     supabase db push
     ```
3. Deploy the functions. `supabase/config.toml` turns off the gateway's JWT check, because each
   function checks the caller itself.
   ```bash
   supabase functions deploy student
   ```
   ```bash
   supabase functions deploy write-story
   ```
   ```bash
   supabase functions deploy listen
   ```
4. Add the API keys as function secrets. The Anthropic key powers "Write with Claude"; the ElevenLabs
   key (from elevenlabs.io → Developers → API Keys, with only Speech to Text allowed) powers the fast
   listener. Without it, reading falls back to the slower on-device listener.
   ```bash
   supabase secrets set ANTHROPIC_API_KEY=<your key>
   ```
   ```bash
   supabase secrets set ELEVENLABS_API_KEY=<your key>
   ```
   Optionally, limit which sites may call the functions:
   ```bash
   supabase secrets set ALLOWED_ORIGINS=https://<you>.github.io
   ```
5. Under **Authentication → URL configuration**:
   - set **Site URL** to `https://<you>.github.io/Talaqa/app/`;
   - add the same URL to **Redirect URLs**, plus `http://localhost:5173/app/` for local work.

   Sign-up confirmation and password reset emails link back there.
6. For recordings to be deleted on time, give the daily clean-up job the project's URL. In the SQL editor:
   ```sql
   select vault.create_secret('https://<your-project-ref>.supabase.co', 'project_url');
   ```

### 2. GitHub Pages
1. **Settings → Pages → Source**: choose **GitHub Actions**.
2. The Supabase URL and publishable key live in `.env.production`. Both are safe to publish.
   To build against a different project, edit that file or set repository variables with the
   same names (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`), which take precedence.
3. Push to `main`. The site appears at `https://<you>.github.io/Talaqa/`.

Without those two values, the site still builds: the landing page and the demo work, and the
app shows an "Almost ready" note in place of sign-in.

## Local development
```bash
npm install
```
```bash
cp .env.example .env.local
```
Fill in `.env.local`, then:
```bash
npm run dev
```
Open http://localhost:5173/. The microphone works on `localhost` and over HTTPS. **Read it myself**
needs Chrome or Edge, or Safari on a Mac or iPad.

## Tests
```bash
npm test
```
```bash
npm run test:db
```
```bash
npm run typecheck
```
- `npm test` runs the scoring unit tests (Vitest).
- `npm run test:db` applies every migration to a throwaway local Postgres 16, then checks the RLS
  policies, grants and triggers. It needs the Postgres server binaries (`initdb`, `pg_ctl`).
- `npm run typecheck` type-checks the frontend.

CI (`.github/workflows/ci.yml`) runs all three, type-checks the Edge Functions with Deno, and
builds the site on every pull request.

## Privacy
The in-app page `/app/#/privacy` explains to schools what is stored and where. In short:
- **Teachers:** name and email.
- **Children:** first names, a PIN, a level and a home dialect.
- **Reads:** the recogniser's text and the scores.
- **Audio:** stored only when the teacher has switched recordings on for the class and the child taps
  **Send to my teacher**; then kept in a private EU bucket for the class's 7, 30 or 90 days, playable
  only by the class's teacher, and deleted automatically. Otherwise a child's own recording stays on
  the device and is dropped after the result page. A recording is never used to identify a child by
  voice (which would make it biometric, special-category data under GDPR). Schools are the
  controller: they should cover recordings in their privacy notice and DPIA before switching them on.
- While a child reads, the audio is streamed to ElevenLabs to be turned into text; ElevenLabs may keep
  it under its own retention policy unless the plan has zero retention.
- **Claude** receives only the level, topic, focus sound and dialect, never children's names or reads.
- **Deletion:** deleting a child deletes all of that child's reads and recordings, and deleting a class deletes everything in it.

## Honest limits
- The speech models were trained on adults and can quietly "correct" a misread into the real word (it
  sometimes hears دهب and writes ذهب), so some slips go unheard. A model fine-tuned on children reading
  Arabic is the next step.
- The fast listener sends children's audio to ElevenLabs. When it can't be used (no credit left on
  the ElevenLabs account, say), the browser's recogniser takes over, which sends the audio to Google
  or Microsoft (Chrome, Edge) or Apple (Safari). Only a browser with no recogniser (Firefox) uses the
  on-device model, which keeps the audio on the device but is slower and less accurate. Schools
  should check that this fits their policy.
- ElevenLabs' accuracy on children reading Arabic hasn't been measured yet (see docs/speech-models.md).
- Speech-to-text can't check short vowels or case endings yet. That needs phoneme-level scoring.
- Benchmarks are provisional until Arabic reading norms by grade exist.
- Classroom noise: headsets and a quiet corner work best.
