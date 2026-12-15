import type { QuizQuestion } from "../../supabase/functions/_shared/quiz.ts";
import raw from "./library-quiz.json" with { type: "json" };

/**
 * The questions for the built-in library, by cover. The database has the same questions
 * (supabase/migrations/20261216000000_comprehension.sql); the demo reads them from here.
 */
export const LIBRARY_QUIZ = raw as Record<string, QuizQuestion[]>;
