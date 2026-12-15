# Talaqa طَلاقة: AI Arabic read-aloud coach (concept prototype)

A single-file demo in three parts:
- **Story**: a seven-slide pitch.
- **Student**: an iPad reading experience.
- **Teacher**: tomorrow's plan, the class, and an evidence pack.

A child reads a vowelled Arabic story aloud. Talaqa checks every word and sorts each
slip into an Arabic-specific reason (dialect, heavy/light letters, dots, long vowels,
endings). It then tells the teacher exactly who needs what tomorrow, and can write a
practice story for each group with Claude.

## Open it on the web

https://aomarmufti.github.io/Talaqa/ (once GitHub Pages is switched on for this repo).
In its own tab, **Read it myself** works in Chrome or Edge, and in Safari on a Mac or iPad.
Inside the Claude viewer, the microphone only works through Claude's dictation. Where that
doesn't take Arabic, the page offers this link instead.

## Run it (laptop)

    ./start.sh          # then open http://localhost:8000 in Chrome or Edge

No Python? Double-click `index.html`, which opens it in Chrome or Edge.

**Inside Claude (the shared link).** The page uses Claude's own features, so there's
nothing to install and no API key to add:
- **Voice:** Hala and **Listen first** speak in a Claude voice.
- **Microphone:** **Read it myself** uses Claude's dictation. Claude asks once for permission.
- **Practice stories:** **Write with Claude** writes them using your Claude account. Claude asks once for permission.

Voice and dictation need Chrome or Edge, or the Claude desktop app's main window, and are
offered only to people in your organization. Anyone else sees the fallbacks below.

**Opened on its own (downloaded file).**
- **Voice:** Hala uses the device's Arabic voice:
  - Mac and iPad: the built-in voice, Majed.
  - Windows: Microsoft Edge's online "natural" voices.
  - No Arabic voice: Hala reads silently and a note says so. The scores are identical.
- **Microphone:** **Read it myself** needs Chrome or Edge, an internet connection and microphone permission.
- **Practice stories:** need an Anthropic API key.

Check the volume before the meeting.

## Demo script (about 5 minutes)
1. **Story** (2 min). Arrow keys or the arrows move between slides:
   - the promise: every child deserves someone who listens;
   - the problem: 7 in 10 ten-year-olds in the region can't read a simple text;
   - the arithmetic: 25 children × 4 minutes = 100 minutes of listening;
   - why Arabic is harder: harakat, dialect, heavy letters.

   On *Meet Talaqa*, press **Watch Hala read**. The small print under it says Hala's read
   is scripted. Say it out loud: it builds trust.
2. **Student** (1.5 min). Hala reads *في السوق* aloud while the words light up.
   - Flip **Harakat** off and on mid-read: the vowel marks fade away and come back.
   - Afterwards, **Listen first** plays a model reading, phrase by phrase.
   - The result is 48 words a minute, 90% accuracy, +6 on last week, with stars and confetti.
   - *Sounds to polish* lets her tap ذَهَب and دَهَب to hear the difference.
   - **Did you understand the story?** opens 3 multiple-choice questions, read aloud by her reading buddy.
     Each is either *Find it in the story* or *Think about it*. After an answer, the sentence that proves it
     lights up. A wrong pick gets a second try, then the story shows the answer. Only first tries count.
   - On the home screen, **My reading buddy** picks who reads to her: classmates Salma or Omar, or Ms Huda.
   - Her self-correction and repetition aren't counted as errors.
3. **Teacher** (1.5 min). Press **Teacher's view**: Hala's drawer opens on her latest read.
   - Each slip comes with its reason, followed by the next step (**Approve**) and the message home.
   - Press **Not a mistake** on a slip. Her accuracy goes up, and the teacher stays in charge.
     That's the answer to "what if the AI is wrong?".
   - **Understanding** shows each question, whether she got it first time, and what she chose first.
     A "reads well but missed the meaning" note appears when accuracy is high and understanding is low.
   - Close the drawer to show **Tomorrow's plan**: readers grouped by the sound they're missing.
   - Then the class table and the error mix.
4. **One more thing**. In a group, press **Write a practice story**: a vowelled story aimed at
   that sound, with a bridge from home dialect to Fusha. **Check, then assign** sends it to an
   Arabic editor first, because AI still makes harakat mistakes. Then **Inspection evidence pack**.
5. Press **العربية** at any point. The whole product switches to Arabic and right to left,
   including results already on screen. The choice is remembered.

## Live AI generation
Inside Claude, **Write with Claude** needs no key. Opened on its own, paste an Anthropic API
key in the practice-story window (it is kept in the browser's localStorage). It then calls
`claude-opus-5-5` with structured JSON output. Without either, a ready-made sample is shown.
Production would call the model from a server.

## Honest limits
- The browser speech recogniser is tuned for adults and may "auto-correct" dialect
  pronunciations. Production needs a speech model fine-tuned on children reading Arabic.
- The classmate voices are the device's adult Arabic voice with the pitch raised. The app can also play a voice
  actor's recordings instead: see [voices/README.md](voices/README.md) for the casting brief and the script. They sound younger,
  not like real children. Production needs a children's voice, recorded or licensed with consent.
- Speech-to-text doesn't check short vowels or case endings. That needs phoneme-level scoring.
- Benchmarks are provisional, and all class data is simulated. Stories and artwork are original.
- Classroom noise: the pilot plan uses headsets and a quiet corner, with reading at home as a second option.
- Children's voices are sensitive: record only with parents' consent, store in the region, and allow deletion at any time.
