// Hala's voice: designs it with ElevenLabs, then records the demo and library stories in it.
//
//   node scripts/hala-voice.ts design                    3 previews of Hala's voice → voice-previews/
//   node scripts/hala-voice.ts create <generated_voice_id>   keep the preview you liked as Hala's voice
//   node scripts/hala-voice.ts use <name or voice_id>    or use a voice designed on elevenlabs.io
//   node scripts/hala-voice.ts render [--force]          record the stories → public/voice/hala/
//   node scripts/hala-voice.ts buddy salma [--force]     Salma's quiz lines in Hala's voice → public/voices/salma/
//
// Needs ELEVENLABS_API_KEY with the Text to Speech and Voices permissions, plus Voice Generation
// for design and create (which also need a paid plan; on the free plan, design Hala on the
// website and pick her with use). Recordings are static files; the app plays them and uses the device's own voice for
// anything without one (stories teachers write, for now).
//
// Hala is a new, designed voice: a bright young woman reading careful Fusha, unhurried, like a
// kind storyteller. ElevenLabs doesn't design children's voices, and no real person's voice is
// cloned. The voice in use was designed on elevenlabs.io from HALA_DESCRIPTION.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tokenizePassage } from "../supabase/functions/_shared/scoring.ts";
import { DEMO_BOOKS } from "../src/app/demo-data.ts";
import { buildSimScript, passageSegments, practiceSegments, simSegments } from "../src/app/sim.ts";
import { clipKey, clipText, segmentTimes, type Alignment, type Manifest } from "../src/lib/narration.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "public/voice/hala");
const PREVIEWS = join(root, "voice-previews");
const MANIFEST = join(OUT, "manifest.json");
const API = "https://api.elevenlabs.io";
const MODEL = "eleven_multilingual_v2";

export const HALA_DESCRIPTION =
  "A warm, bright young Moroccan woman in her twenties, reading a children's story aloud in clear Modern " +
  "Standard Arabic (fusha), pronouncing every vowel. A light, gentle, friendly voice with a smile in it. " +
  "She reads at an unhurried, careful pace with small pauses between phrases, like a kind storyteller " +
  "reading to a class. Clean, close-microphone studio recording with no background noise or music.";

const PREVIEW_TEXT = DEMO_BOOKS[1].body;

// How Hala reads: steady, a little slower than conversation, so a child can follow along. High
// stability, no style and one fixed seed keep her sounding the same in every recording.
const VOICE_SETTINGS = { stability: 0.8, similarity_boost: 0.85, style: 0, use_speaker_boost: true, speed: 0.88 };
const SEED = 4242;

async function audioOf(path: string, body: unknown): Promise<Buffer> {
  const key = process.env.ELEVENLABS_API_KEY;
  const r = await fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "xi-api-key": key } : {}) },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status} on ${path}: ${await r.text()}`);
  return Buffer.from(await r.arrayBuffer());
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const key = process.env.ELEVENLABS_API_KEY;
  const r = await fetch(API + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "xi-api-key": key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const text = await r.text();
    if (r.status === 401) throw new Error(`ElevenLabs refused the key (${path}): ${text}\nGive the key the Text to Speech, Voices and Voice Generation permissions.`);
    throw new Error(`ElevenLabs ${r.status} on ${path}: ${text}`);
  }
  return (await r.json()) as T;
}

function readManifest(): Manifest | null {
  try { return JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest; } catch { return null; }
}
function writeManifest(m: Manifest): void {
  mkdirSync(OUT, { recursive: true });
  const clips = Object.fromEntries(Object.entries(m.clips).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(MANIFEST, JSON.stringify({ ...m, clips }, null, 1) + "\n");
}

async function design(): Promise<void> {
  const out = await api<{ previews: { generated_voice_id: string; audio_base_64: string; duration_secs?: number }[] }>(
    "/v1/text-to-voice/design",
    { voice_description: HALA_DESCRIPTION, model_id: "eleven_multilingual_ttv_v2", text: PREVIEW_TEXT },
  );
  mkdirSync(PREVIEWS, { recursive: true });
  out.previews.forEach((p, i) => {
    const f = join(PREVIEWS, `hala-${i + 1}.mp3`);
    writeFileSync(f, Buffer.from(p.audio_base_64, "base64"));
    console.log(`${f}\n  generated_voice_id: ${p.generated_voice_id}`);
  });
  console.log("\nListen, then: node scripts/hala-voice.ts create <generated_voice_id>");
}

async function create(generated: string): Promise<void> {
  const v = await api<{ voice_id: string }>("/v1/text-to-voice", {
    voice_name: "Hala (Talaqa)",
    voice_description: HALA_DESCRIPTION,
    generated_voice_id: generated,
  });
  keep(v.voice_id);
}

/** Uses a voice already on the account (e.g. one designed on elevenlabs.io), by name or id. */
async function use(nameOrId: string): Promise<void> {
  const { voices } = await api<{ voices: { voice_id: string; name: string }[] }>("/v2/voices?page_size=100");
  const want = nameOrId.toLowerCase();
  const v = voices.find((x) => x.voice_id === nameOrId) ?? voices.find((x) => x.name.toLowerCase() === want) ??
    voices.find((x) => x.name.toLowerCase().startsWith(want));
  if (!v) throw new Error(`No voice called "${nameOrId}". On the account: ${voices.map((x) => x.name).join(", ")}`);
  console.log(`Using ${v.name}.`);
  keep(v.voice_id);
}

function keep(id: string): void {
  const old = readManifest();
  writeManifest({ voice: { name: "Hala", id, model: MODEL }, clips: old?.voice.id === id ? old.clips : {} });
  console.log(`Hala's voice: ${id}. Now: node scripts/hala-voice.ts render`);
}

/** Every text Hala records: each demo book (and its scripted slips, if it has any) and the library. */
function wanted(): { name: string; segments: string[] }[] {
  const out: { name: string; segments: string[] }[] = [];
  for (const b of DEMO_BOOKS) {
    const tokens = tokenizePassage(b.body);
    out.push({ name: `${b.title} (story)`, segments: passageSegments(tokens) });
    // Hala reads the demo books without slips: her read is the story recording above.
    if (Object.keys(b.sim).length) out.push({ name: `${b.title} (Hala's demo read)`, segments: simSegments(buildSimScript(b, tokens).evts) });
  }
  out.push({ name: "practice words", segments: practiceSegments() });
  const sql = readFileSync(join(root, "supabase/migrations/20261215000100_library.sql"), "utf8");
  for (const m of sql.matchAll(/\(null,\s*'([^']+)',\s*'([^']+)',/g)) {
    out.push({ name: `${m[1]} (library)`, segments: passageSegments(tokenizePassage(m[2])) });
  }
  const seen = new Set<string>();
  return out.filter((x) => { const k = clipKey(x.segments); if (seen.has(k)) return false; seen.add(k); return true; });
}

async function render(force: boolean): Promise<void> {
  const m = readManifest();
  if (!m?.voice.id) throw new Error("No voice yet: run design, then create.");
  const items = wanted();
  let made = 0;
  for (const it of items) {
    const key = clipKey(it.segments);
    if (m.clips[key] && !force) continue;
    const text = clipText(it.segments);
    const r = await api<{ audio_base64: string; alignment: Alignment }>(
      `/v1/text-to-speech/${m.voice.id}/with-timestamps?output_format=mp3_44100_64`,
      { text, model_id: m.voice.model, voice_settings: VOICE_SETTINGS, seed: SEED },
    );
    const file = `${key}.mp3`;
    writeFileSync(join(OUT, file), Buffer.from(r.audio_base64, "base64"));
    m.clips[key] = { file, times: segmentTimes(it.segments, r.alignment) };
    writeManifest(m);
    made++;
    console.log(`recorded ${it.name}: ${text.length} characters`);
  }
  // Drop recordings of texts that changed or went away.
  const keep = new Set(items.map((x) => clipKey(x.segments)));
  for (const k of Object.keys(m.clips)) if (!keep.has(k)) delete m.clips[k];
  for (const f of readdirSync(OUT)) if (f.endsWith(".mp3") && !keep.has(f.slice(0, -4))) rmSync(join(OUT, f));
  writeManifest(m);
  console.log(`${made} recorded, ${items.length} in all.`);
}

/**
 * Records a girl buddy's quiz lines (her hello, the questions, answers, evidence sentences, praise) in
 * Hala's voice, one file per line as public/voices/README.md asks, until a voice actor's recordings
 * replace them. Story phrases and single words are left out: Hala's story recordings already say those.
 */
async function buddy(id: string, force: boolean): Promise<void> {
  const m = readManifest();
  if (!m?.voice.id) throw new Error("No voice yet: run use Hala first.");
  const lines = JSON.parse(readFileSync(join(root, "public/voices/lines.json"), "utf8")) as Record<string, string>;
  const dir = join(root, "public/voices", id);
  mkdirSync(dir, { recursive: true });
  const mf = join(dir, "manifest.json");
  const old = (() => { try { return JSON.parse(readFileSync(mf, "utf8")) as Record<string, { text: string }>; } catch { return {}; } })();
  const want = Object.keys(lines).filter((k) => k === `hi-${id}` || /-q\d+(-o\d+|-ev)?$/.test(k) || /^(praise|retry|end)\b/.test(k));
  let made = 0, chars = 0;
  for (const k of want) {
    if (!force && old[k]?.text === lines[k]) continue;
    const audio = await audioOf(`/v1/text-to-speech/${m.voice.id}?output_format=mp3_44100_64`, {
      text: lines[k], model_id: m.voice.model, voice_settings: VOICE_SETTINGS, seed: SEED,
    });
    writeFileSync(join(dir, `${k}.mp3`), audio);
    made++;
    chars += lines[k].length;
  }
  console.log(`${made} recorded (${chars} characters), ${want.length} lines in all. Now: node tools/voice-lines.mjs --manifest ${id}`);
}

const [cmd, arg] = process.argv.slice(2);
const run = cmd === "design" ? design() : cmd === "create" && arg ? create(arg) : cmd === "use" && arg ? use(arg) : cmd === "render" ? render(arg === "--force") :
  cmd === "buddy" && arg ? buddy(arg, process.argv[4] === "--force") : null;
if (!run) {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 7).join("\n"));
  process.exit(1);
}
run.catch((e: Error) => { console.error(e.message); process.exit(1); });
