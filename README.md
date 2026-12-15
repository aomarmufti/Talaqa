# Talaqa طَلاقة: AI Arabic read-aloud coach (concept prototype)

A single-file demo in three parts:
- **Story**: a seven-slide pitch.
- **Student**: an iPad reading experience.
- **Teacher**: tomorrow's plan, the class, and an evidence pack.

A child reads a vowelled Arabic story aloud. Talaqa checks every word and sorts each
slip into an Arabic-specific reason (dialect, heavy/light letters, dots, long vowels,
endings). It then tells the teacher exactly who needs what tomorrow, and can write a
practice story for each group with Claude.

## Run it (laptop)

    ./start.sh          # then open http://localhost:8000 in Chrome or Edge

No Python? Double-click `index.html`, which opens it in Chrome or Edge.

**Sound.** The demo reader ("Hala") is voiced by the browser's own Arabic voice:
- Mac and iPad: Safari or Chrome. The Arabic voice is called Majed and is built in.
- Windows: Microsoft Edge (its online "natural" Arabic voices).
- Without an Arabic voice: Hala reads silently and a note says so. The scores are identical.

Check the volume before the meeting.

**Your own voice.** Press **Read it myself**. This needs Chrome or Edge, an internet
connection (the browser's speech service) and microphone permission. It only works from
the downloaded file: the claude.ai artifact viewer blocks microphones, and the app explains
this if you press the button there.

## Demo script (about 5 minutes)
1. **Story** (2 min). Arrow keys or the arrows move between slides:
   - the promise: every child deserves someone who listens;
   - the problem: 7 in 10 ten-year-olds in the region can't read a simple text;
   - the arithmetic: 25 children × 4 minutes = 100 minutes of listening;
   - why Arabic is harder: harakat, dialect, heavy letters.

   On *Meet Talaqa*, press **Watch Hala read**.
2. **Student** (1.5 min). Hala reads *في السوق* aloud while the words light up.
   - Flip **Harakat** off and on mid-read: the vowel marks fade away and come back.
   - The result is 48 words a minute, 90% accuracy, +6 on last week, with stars and confetti.
   - *Sounds to polish* lets her tap ذَهَب and دَهَب to hear the difference.
   - Her self-correction and repetition aren't counted as errors.
3. **Teacher** (1.5 min). Press **Teacher's view**: Hala's drawer opens on her latest read.
   - Each slip comes with its reason, followed by the next step (**Approve**) and the message home.
   - Close the drawer to show **Tomorrow's plan**: readers grouped by the sound they're missing.
   - Then the class table and the error mix.
4. **One more thing**. In a group, press **Write a practice story**: a vowelled story aimed at
   that sound, with a bridge from home dialect to Fusha. Then **Inspection evidence pack**.
5. Press **العربية** at any point. The whole product switches to Arabic and right to left,
   including results already on screen. The choice is remembered.

## Live AI generation
Paste an Anthropic API key in the practice-story window (it is kept in the browser's
localStorage). It calls `claude-opus-5-5` with structured JSON output. Without a key, a
ready-made sample is shown. This is for a demo only: production would call the model from a server.

## Honest limits
- The browser speech recogniser is tuned for adults and may "auto-correct" dialect
  pronunciations. Production needs a speech model fine-tuned on children reading Arabic.
- Speech-to-text doesn't check short vowels or case endings. That needs phoneme-level scoring.
- Benchmarks and all class data are illustrative or simulated. Stories and artwork are original.
