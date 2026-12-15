#!/usr/bin/env node
// Writes the voice actor's recording script from the text in legacy/prototype.html, so the two never drift apart.
//
//   node tools/voice-lines.mjs                  writes voices/lines.json and voices/SCRIPT.md
//   node tools/voice-lines.mjs --manifest salma lists the clips found in voices/salma/ in its manifest.json
//
// The manifest stores, for each clip, the text it was recorded from. The app plays a clip only while the page
// still says exactly that, so a changed line falls back to the device voice instead of playing old audio.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const voices = path.join(root, 'voices');
const AUDIO = /\.(mp3|m4a|wav|ogg)$/i;

const arg = process.argv.indexOf('--manifest');
if (arg > -1) {
  const id = process.argv[arg + 1];
  const dir = path.join(voices, id || '');
  if (!id || !fs.existsSync(dir)) { console.error(`No folder voices/${id || '<buddy>'}`); process.exit(1); }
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
  const missing = Object.keys(lines).filter(k => !(k in manifest) && !(k.startsWith('hello-') && k !== `hello-${id}`));
  console.log(`voices/${id}/manifest.json: ${Object.keys(manifest).length} clips.`);
  if (unknown.length) console.log(`Not a line id (check the file name): ${unknown.join(', ')}`);
  if (stale.length) console.log(`The script changed since these were recorded, so the app won't play them. Re-record: ${stale.join(', ')}`);
  if (missing.length) console.log(`Not recorded yet (the device voice reads these): ${missing.length}`);
  process.exit(0);
}

// Pull the content and the app's own text functions out of the page, so phrases split exactly as the app splits them.
const html = fs.readFileSync(path.join(root, 'legacy', 'prototype.html'), 'utf8');
const grab = re => { const m = html.match(re); if (!m) throw new Error('Not found in legacy/prototype.html: ' + re); return m[0]; };
const fn = name => {
  const start = html.indexOf(`function ${name}(`); if (start < 0) throw new Error('No function ' + name);
  let i = html.indexOf('{', start), depth = 0;
  for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}' && --depth === 0) break; }
  return html.slice(start, i + 1);
};
const src = [
  grab(/const DIACRITICS = .*;/), grab(/const PUNCT = .*;/),
  fn('stripDiacritics'), fn('norm'), fn('tokenizePassage'), fn('phrasesOf'), fn('evSentence'),
  grab(/const PASSAGES = \[[\s\S]*?\n\];/), grab(/const QUIZ = \{[\s\S]*?\n\};/), 'PASSAGES.forEach(p=>{ p.quiz = QUIZ[p.id]; });',
  grab(/const BUDDIES = \[[\s\S]*?\n\];/), grab(/const PRAISE = .*;/), grab(/const RETRY = .*;/), grab(/const QUIZ_END = .*;/),
  grab(/const PAIRS = .*;/),
  'return {PASSAGES, BUDDIES, PRAISE, RETRY, QUIZ_END, PAIRS, PUNCT, tokenizePassage, phrasesOf, evSentence};',
].join('\n');
const C = new Function(src)();

const lines = {}, rows = [], seen = new Set();   // rows: [section, id, text, note]
const clipKey = t => String(t).replace(/[«»"“”]/g, '').replace(/\s+/g, ' ').trim();   // as in legacy/prototype.html
// A line already in the script (a proof sentence that is also a story phrase) is recorded once: the app finds it by its text.
const add = (sec, id, text, note = '') => { const k = clipKey(text); if (seen.has(k)) return; seen.add(k); lines[id] = text; rows.push([sec, id, text, note]); };

for (const b of C.BUDDIES) add('Hello (each buddy records only their own)', `hello-${b.id}`, b.hello, `${b.en} says hello to Hala`);

const words = new Map();
for (const p of C.PASSAGES) {
  const sec = `${C.PASSAGES.indexOf(p) + 1}. ${p.title}`, toks = C.tokenizePassage(p.text);
  C.phrasesOf(toks).forEach((ph, i) => add(sec, `${p.id}-p${String(i + 1).padStart(2, '0')}`, ph.map(k => toks[k].disp).join(' '), i ? '' : 'Model reading, one phrase per file'));
  (p.quiz || []).forEach((q, i) => {
    const n = `${p.id}-q${i + 1}`;
    add(sec, n, q.q, `Question: ${q.en}`);
    q.o.forEach((o, k) => add(sec, `${n}-o${k + 1}`, o, k === q.a ? 'Answer (the right one)' : 'Answer'));
    if (q.ev) add(sec, `${n}-ev`, C.evSentence(p, q.ev).replace(/[«»"]/g, ''), 'The sentence that proves the answer');
  });
  toks.forEach(t => { const w = t.disp.replace(C.PUNCT, ''); if (w && !words.has(w)) words.set(w, p.id); });
}
const common = 'Cheering Hala on';
C.PRAISE.forEach((t, i) => add(common, `praise-${i + 1}`, t, 'Right answer'));
add(common, 'retry', C.RETRY, 'Wrong answer, kindly');
add(common, 'end-all', C.QUIZ_END.all, 'All questions right');
add(common, 'end-some', C.QUIZ_END.some, 'End of the questions');

const pairNote = 'Say it exactly as written, even where it is the "wrong" sound: the app plays the two side by side';
for (const [a, b] of Object.values(C.PAIRS)) for (const w of [a, b]) if (!words.has(w)) words.set(w, 'pair');
let n = 0;
for (const [w, from] of words) add('Single words (tapped in the story, or in "Sounds to polish")', `w-${String(++n).padStart(3, '0')}`, w, from === 'pair' ? pairNote : '');

fs.mkdirSync(voices, { recursive: true });
fs.writeFileSync(path.join(voices, 'lines.json'), JSON.stringify(lines, null, 1) + '\n');

const md = [`# Talaqa recording script`, '',
  `${rows.length} lines. Save each line as its own file, named with its file name: for example \`B-p01.mp3\`.`,
  'Read with the vowel marks exactly as written, including the endings. Leave half a second of silence before and after each line.',
  'This file is generated by `node tools/voice-lines.mjs` from legacy/prototype.html. Edit the prototype, not this file.', ''];
let sec = '';
for (const [s, id, text, note] of rows) {
  if (s !== sec) { md.push('', `## ${s}`, '', '| File name | Line | Notes |', '|---|---|---|'); sec = s; }
  md.push(`| \`${id}\` | <span dir="rtl" lang="ar">${text.replace(/\|/g, '\\|')}</span> | ${note} |`);
}
fs.writeFileSync(path.join(voices, 'SCRIPT.md'), md.join('\n') + '\n');
console.log(`Wrote voices/lines.json and voices/SCRIPT.md: ${rows.length} lines (${n} single words).`);
