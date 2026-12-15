// Claude as an optional helper for stories: it polishes a teacher's own draft, or drafts one
// from scratch. Either way the story is saved "in review": no child sees it until a person
// has checked the harakat and approved it.
import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import { cleanQuiz, type QuizQuestion } from "../_shared/quiz.ts";
import { adminClient, corsHeaders, fail, HttpError, int, json, readJson, requireTeacher, str } from "../_shared/http.ts";

const MODEL = "claude-opus-5-5";
const STORIES_PER_HOUR = 20;

const FOCUS: Record<string, string> = {
  dialect: "sounds that home dialects replace: ث (often said ت or س), ذ (often said د or ز), ظ and ق",
  emphatic: "heavy (emphatic) versus light letters: ط/ت, ص/س, ض/د, ق/ك",
  dots: "look-alike letters told apart only by their dots: ب ت ث ن ي, ج ح خ, ف ق",
  longvowel: "long vowels ا و ي contrasted with short vowels (for example كَتَبَ / كَاتِب)",
  ending: "word endings and case endings (إعراب), including tanween",
  guess: "longer words that must be decoded syllable by syllable rather than guessed from the first letter",
  omission: "short, clear sentences that reward tracking every word, including small function words",
  other: "a broad mix of common decodable words",
};

const DIALECTS: Record<string, string> = {
  levantine: "Levantine (Jordanian, Palestinian, Syrian, Lebanese)",
  gulf: "Gulf (Emirati, Kuwaiti, Qatari, Bahraini, Omani)",
  saudi: "Saudi (Najdi or Hijazi)",
  egyptian: "Egyptian",
  maghrebi: "Maghrebi (Moroccan, Algerian, Tunisian)",
  iraqi: "Iraqi",
  other: "a common spoken Arabic dialect",
};

const COVERS = ["cat", "market", "bee", "hello", "beach", "book"] as const;

const SYSTEM =
  "You write levelled Arabic reading passages for children in Arab-world schools. " +
  "Write Modern Standard Arabic with complete, grammatically correct tashkeel, including case endings, on every word. " +
  "Content is warm, culturally relevant to the Arab world, and suitable for young children.";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "passage", "glossary", "quiz", "cover"],
  properties: {
    title: { type: "string", description: "Short title in fully vowelled MSA" },
    passage: { type: "string", description: "The passage in Modern Standard Arabic with full tashkeel on every word" },
    glossary: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["dialect", "msa", "en"],
        properties: { dialect: { type: "string" }, msa: { type: "string" }, en: { type: "string" } },
      },
    },
    quiz: {
      type: "array",
      description: "Multiple-choice comprehension questions about the passage",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["t", "q", "en", "o", "a", "ev"],
        properties: {
          t: { type: "string", enum: ["find", "think"], description: "find: the answer is written in the passage; think: it has to be worked out" },
          q: { type: "string", description: "The question in fully vowelled MSA" },
          en: { type: "string", description: "The question in English, for the teacher" },
          o: { type: "array", items: { type: "string" }, description: "Three short choices in vowelled MSA" },
          a: { type: "integer", description: "Index (0-2) of the right choice" },
          ev: { type: "string", description: "The words in the passage that prove the answer, copied character for character" },
        },
      },
    },
    cover: { type: "string", enum: [...COVERS], description: "The illustration that best fits the story" },
  },
};

interface Story {
  title: string;
  passage: string;
  glossary: { dialect: string; msa: string; en: string }[];
  quiz: QuizQuestion[];
  cover: string;
}

function parseStory(text: string): Story {
  const g = JSON.parse(text);
  if (typeof g?.title !== "string" || typeof g?.passage !== "string" || !g.passage.trim()) {
    throw new HttpError(502, "bad_story", "The model's reply was missing the title or passage");
  }
  return {
    title: g.title.trim().slice(0, 120),
    passage: g.passage.trim().slice(0, 6000),
    glossary: (Array.isArray(g.glossary) ? g.glossary : [])
      .filter((x: unknown) => x && typeof x === "object")
      .slice(0, 8)
      .map((x: Record<string, unknown>) => ({ dialect: String(x.dialect ?? ""), msa: String(x.msa ?? ""), en: String(x.en ?? "") })),
    quiz: cleanQuiz(g.quiz, g.passage),
    cover: COVERS.includes(g.cover) ? g.cover : "book",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  try {
    const db = adminClient();
    const teacherId = await requireTeacher(req, db);
    const body = await readJson(req);
    const classId = str(body.class_id, 64);
    const { data: cls } = await db.from("classes").select("id").eq("id", classId).eq("teacher_id", teacherId).maybeSingle();
    if (!cls) throw new HttpError(404, "no_class");

    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await db.from("passages").select("id", { count: "exact", head: true })
      .eq("created_by", teacherId).eq("source", "claude").gte("created_at", since);
    if ((count ?? 0) >= STORIES_PER_HOUR) throw new HttpError(429, "too_many_stories");

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new HttpError(503, "ai_not_configured", "ANTHROPIC_API_KEY is not set for this project");

    const level = int(body.level, 1, 23, 6);
    const focus = FOCUS[str(body.focus, 20)] ? str(body.focus, 20) : "other";
    const dialect = DIALECTS[str(body.dialect, 20)] ? str(body.dialect, 20) : "levantine";
    const topic = str(body.topic, 120) || "a day with family";
    const draft = str(body.draft, 6000);
    const draftTitle = str(body.title, 120);

    const prompt = draft ? `Polish a teacher's own draft of a reading passage. It is their story: keep its characters, events, order and wording wherever they are already correct, and do not write a different story.
- Add complete, correct tashkeel, including case endings, to every word.
- Fix spelling and grammar, and replace any dialect wording in the passage with Modern Standard Arabic.
- Reading level: ${level} on a 1–23 scale (1 = KG1 emergent reader, 23 = Grade 12). Keep the length close to the draft; simplify only words or sentences well above that level.
${focus === "other" ? "" : `- Decoding focus: ${FOCUS[focus]}. Where it fits naturally, prefer a word with these sounds, but do not rewrite the story for it.\n`}- Title: ${draftTitle ? `keep the teacher's title, vowelled: ${draftTitle}` : "suggest a short title that fits the story"}.
- Dialect bridge: list up to 4 words a child who speaks ${DIALECTS[dialect]} Arabic at home would say for ideas in the passage, each with its MSA equivalent (vowelled, as it appears in the passage) and an English gloss.
- Add 3 multiple-choice comprehension questions in vowelled MSA, each with 3 short choices and the index of the right one. Two ask for facts written in the passage (type "find"); one asks the reader to work something out (type "think"). For each, copy the words of the passage that prove the answer character for character. Vary which choice is right, and keep the wrong choices plausible but clearly wrong.
- Choose the cover illustration that best fits the story.

The teacher's draft:
<draft>
${draft}
</draft>` : `Write one original reading passage.
- Reading level: ${level} on a 1–23 scale (1 = KG1 emergent reader, 23 = Grade 12). Aim for about ${Math.round(12 + level * 4.5)} words, with vocabulary and sentence length suited to that level.
- Topic: ${topic}
- Decoding focus: ${FOCUS[focus]}. Use several words with these sounds, including at least two natural minimal-pair contrasts where possible.
- Dialect bridge: list 4 words a child who speaks ${DIALECTS[dialect]} Arabic at home would say for ideas in the passage, each with its MSA equivalent (vowelled, as it appears in the passage) and an English gloss.
- Add 3 multiple-choice comprehension questions in vowelled MSA, each with 3 short choices and the index of the right one. Two ask for facts written in the passage (type "find"); one asks the reader to work something out (type "think"). For each, copy the words of the passage that prove the answer character for character. Vary which choice is right, and keep the wrong choices plausible but clearly wrong.
- Choose the cover illustration that best fits the story.`;

    const client = new Anthropic({ apiKey });
    let story: Story;
    try {
      const resp = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: "user", content: prompt }],
      });
      if (resp.stop_reason === "refusal") throw new HttpError(422, "declined", "The model declined this request");
      if (resp.stop_reason === "max_tokens") throw new HttpError(502, "bad_story", "The reply was cut off");
      const text = resp.content.find((b) => b.type === "text");
      if (!text || text.type !== "text") throw new HttpError(502, "bad_story", "No text in the reply");
      story = parseStory(text.text);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (e instanceof SyntaxError) throw new HttpError(502, "bad_story", "The reply was not valid JSON");
      if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "ai_busy", e.message);
      if (e instanceof Anthropic.AuthenticationError) throw new HttpError(503, "ai_not_configured", e.message);
      if (e instanceof Anthropic.APIError) throw new HttpError(502, "ai_error", `${e.status}: ${e.message}`);
      throw e;
    }

    const { data: saved, error } = await db.from("passages").insert({
      class_id: classId,
      title: story.title,
      body: story.passage,
      level,
      band_en: draft ? "Class story" : "Practice story",
      band_ar: draft ? "قصة الصف" : "قصة تدريب",
      cover: story.cover,
      benchmark_wcpm: Math.round(20 + level * 5),
      status: "in_review",
      source: "claude",
      focus,
      dialect,
      glossary: story.glossary,
      quiz: story.quiz,
      questions: story.quiz.map((q) => q.q),
      created_by: teacherId,
    }).select("*").single();
    if (error) throw error;
    return json(req, { passage: saved });
  } catch (e) {
    return fail(req, e);
  }
});
