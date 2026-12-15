#!/usr/bin/env node
// Writes the voice actor's recording script from the app's own text, so the two never drift apart:
// the library stories (supabase/migrations), their questions (src/lib/library-quiz.json) and what the
// reading buddies say (src/lib/buddies.ts).
//
//   node tools/voice-lines.mjs                  writes public/voices/lines.json and SCRIPT.md
//   node tools/voice-lines.mjs --manifest salma lists the clips found in public/voices/salma/ in its manifest.json
//
// The manifest stores, for each clip, the text it was recorded from. The app plays a clip only while it
// still says exactly that, so a changed line falls back to the device voice instead of playing old audio.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const voices = path.join(root, 'public', 'voices');
const AUDIO = /\.(mp3|m4a|wav|ogg)$/i;

const arg = process.argv.indexOf('--manifest');
if (arg > -1) {
  const id = process.argv[arg + 1];
  const dir = path.join(voices, id || '');
  if (!id || !fs.existsSync(dir)) { console.error(`No folder public/voices/${id || '<buddy>'}`); process.exit(1); }
  const lines = JSON.parse(fs.readFileSync(path.join(voices, 'lines.json'), 'utf8'));
  const mf = path.join(dir, 'manifest.json'), old = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : {};
  const manifest = {}, unknown = [], stale = [];
  for (const f of fs.readdirSync(dir).filter(f => AUDIO.test(f)).sort()) {
    const key = f.replace(AUDIO, ''), bytes = fs.statSync(path.join(dir, f)).size;
    if (!(key in lines)) { unknown.push(f); continue; }
    // A clip already listed keeps the text it was recorded from; only a new or replaced file takes today's text.
    const prev = old[key], text = prev && prev.file === f && prev.bytes === bytes ? prev.text : lines[key];
    manifest[key] = {file: f, bytes, text};
    if (text !== lines[key]) stale.push(key);
  }
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 1) + '\n');
  const missing = Object.keys(lines).filter(k => !(k in manifest) && !(k.startsWith('hi-') && k !== `hi-${id}`));
  console.log(`public/voices/${id}/manifest.json: ${Object.keys(manifest).length} clips.`);
  if (unknown.length) console.log(`Not a line id (check the file name): ${unknown.join(', ')}`);
  if (stale.length) console.log(`The script changed since these were recorded, so the app won't play them. Re-record: ${stale.join(', ')}`);
  if (missing.length) console.log(`Not recorded yet (the device voice reads these): ${missing.length}`);
  process.exit(0);
}

// The app's own content and text functions, so phrases split exactly as the app splits them.
const imp = f => import(pathToFileURL(path.join(root, f)).href);
const { PUNCT, tokenizePassage } = await imp('supabase/functions/_shared/scoring.ts');
const { evSentence } = await imp('supabase/functions/_shared/quiz.ts');
const { BUDDIES, PRAISE, RETRY, QUIZ_END, clipKey, phrasesOf } = await imp('src/lib/buddies.ts');
const QUIZ = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/library-quiz.json'), 'utf8'));
// The library stories, as the database has them. (Stories a class adds are read by the device voice.)
const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20261215000100_library.sql'), 'utf8');
const STORIES = [...sql.matchAll(/\(null, '([^']*)',\s*'([^']*)',\s*(\d+), '[^']*', '[^']*', '(\w+)'/g)]
  .map(m => ({ title: m[1], body: m[2], level: Number(m[3]), cover: m[4] }))
  .sort((a, b) => a.level - b.level);
if (!STORIES.length) throw new Error('No stories found in the library migration');
// The minimal pairs in "Sounds to polish" (src/lib/content.ts imports browser code, so the object is read from the file).
const content = fs.readFileSync(path.join(root, 'src/lib/content.ts'), 'utf8');
const PAIRS = new Function('return ' + content.match(/export const PAIRS[^=]*= (\{.*\});/)[1])();

const lines = {}, rows = [], seen = new Set();   // rows: [section, id, text, note]
// A line already in the script (a proof sentence that is also a story phrase) is recorded once: the app finds it by its text.
const add = (sec, id, text, note = '') => { const k = clipKey(text); if (seen.has(k)) return; seen.add(k); lines[id] = text; rows.push([sec, id, text, note]); };

for (const b of BUDDIES) add('Hello (each buddy records only their own)', `hi-${b.id}`, b.hello, `${b.en} says hello`);

const words = new Map();
STORIES.forEach((p, si) => {
  const sec = `${si + 1}. ${p.title}`, toks = tokenizePassage(p.body);
  phrasesOf(toks).forEach((ph, i) => add(sec, `${p.cover}-p${String(i + 1).padStart(2, '0')}`, ph.map(k => toks[k].disp).join(' '), i ? '' : 'Model reading, one phrase per file'));
  (QUIZ[p.cover] || []).forEach((q, i) => {
    const n = `${p.cover}-q${i + 1}`;
    add(sec, n, q.q, `Question: ${q.en}`);
    q.o.forEach((o, k) => add(sec, `${n}-o${k + 1}`, o, k === q.a ? 'Answer (the right one)' : 'Answer'));
    if (q.ev) add(sec, `${n}-ev`, evSentence(p.body, q.ev), 'The sentence that proves the answer');
  });
  toks.forEach(t => { const w = t.disp.replace(PUNCT, ''); if (w && !words.has(w)) words.set(w, p.cover); });
});
const common = 'Cheering the reader on';
PRAISE.forEach((t, i) => add(common, `praise-${i + 1}`, t, 'Right answer'));
add(common, 'retry', RETRY, 'Wrong answer, kindly');
add(common, 'end-all', QUIZ_END.all, 'All questions right');
add(common, 'end-some', QUIZ_END.some, 'End of the questions');

const pairNote = 'Say it exactly as written, even where it is the "wrong" sound: the app plays the two side by side';
for (const [a, b] of Object.values(PAIRS)) for (const w of [a, b]) if (!words.has(w)) words.set(w, 'pair');
let n = 0;
for (const [w, from] of words) add('Single words (tapped in the story, or in "Sounds to polish")', `w-${String(++n).padStart(3, '0')}`, w, from === 'pair' ? pairNote : '');

fs.mkdirSync(voices, { recursive: true });
fs.writeFileSync(path.join(voices, 'lines.json'), JSON.stringify(lines, null, 1) + '\n');

const md = [`# Talaqa recording script`, '',
  `${rows.length} lines. Save each line as its own file, named with its file name: for example \`market-p01.mp3\`.`,
  'Read with the vowel marks exactly as written, including the endings. Leave half a second of silence before and after each line.',
  'This file is generated by `node tools/voice-lines.mjs` from the app\'s own text. Change the app, not this file.', ''];
let sec = '';
for (const [s, id, text, note] of rows) {
  if (s !== sec) { md.push('', `## ${s}`, '', '| File name | Line | Notes |', '|---|---|---|'); sec = s; }
  md.push(`| \`${id}\` | <span dir="rtl" lang="ar">${text.replace(/\|/g, '\\|')}</span> | ${note} |`);
}
fs.writeFileSync(path.join(voices, 'SCRIPT.md'), md.join('\n') + '\n');
console.log(`Wrote public/voices/lines.json and public/voices/SCRIPT.md: ${rows.length} lines (${n} single words).`);
