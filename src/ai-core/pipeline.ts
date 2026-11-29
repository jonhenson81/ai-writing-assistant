import { BookBrief, StoryBlueprint, validateBrief, createEmptyBlueprint, buildGenerationInput } from "./types";

/** Prepare a reviewable outline scaffold. This is intentionally not presented as AI-generated prose. */
export function prepareBlueprint(brief: BookBrief): { blueprint?: StoryBlueprint; issues: ReturnType<typeof validateBrief> } {
  const issues = validateBrief(brief);
  if (issues.length) return { issues };
  return { blueprint: createEmptyBlueprint(brief), issues: [] };
}

/** Create bounded, ordered chapter batches to avoid unbounded generation requests. */
export function planChapterBatches(
  brief: BookBrief,
  blueprint: StoryBlueprint,
  batchSize = 1,
): Array<ReturnType<typeof buildGenerationInput>> {
  const safeBatchSize = Math.max(1, Math.min(5, Math.trunc(batchSize) || 1));
  const numbers = blueprint.chapters.map((chapter) => chapter.number);
  const batches: Array<ReturnType<typeof buildGenerationInput>> = [];
  for (let offset = 0; offset < numbers.length; offset += safeBatchSize) {
    batches.push(buildGenerationInput(brief, blueprint, numbers.slice(offset, offset + safeBatchSize)));
  }
  return batches;
}

export function compareText(before: string, after: string) {
  const beforeWords = before.trim() ? before.trim().split(/\s+/u).length : 0;
  const afterWords = after.trim() ? after.trim().split(/\s+/u).length : 0;
  return {
    beforeWords,
    afterWords,
    wordDelta: afterWords - beforeWords,
    changed: before !== after,
  };
}

/** A revision is only a candidate. Promotion must be a separate explicit writer action. */
export function createRevisionCandidate(input: {
  bookId: number;
  label: string;
  scope: "whole_book" | "chapter_range" | "chapter" | "scene";
  request: string;
  baseVersionId?: number;
  candidateContent: string;
  changeSummary?: string;
}) {
  if (!input.request.trim()) throw new Error("A revision request is required.");
  if (!input.candidateContent.trim()) throw new Error("A candidate manuscript cannot be empty.");
  return {
    ...input,
    changeSummary: input.changeSummary ?? "",
    status: "pending" as const,
    comparison: compareText("", input.candidateContent),
  };
}

import type { BookBrief } from "./types";

type ChatProvider = {
  chat: (messages: Array<{ role: "system" | "user" | "assistant"; content: string }>, options?: { maxTokens?: number; temperature?: number }) => Promise<{ text: string }>;
};

function parseObject(text: string): Record<string, unknown> {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The local model did not return a JSON object. Try again or use a model with stronger instruction following.");
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Uses real local inference to build the book plan in small, retryable chapter batches. */
export async function generateStoryBlueprint(provider: ChatProvider, brief: BookBrief): Promise<StoryBlueprint> {
  const issues = validateBrief(brief);
  if (issues.length) throw new Error(issues.map((issue) => issue.message).join(" "));
  const core = await provider.chat([
    { role: "system", content: "You are a professional developmental editor and story architect. Return valid JSON only. Do not write chapter prose." },
    { role: "user", content: `Create the high-level story blueprint for this book. Return exactly one JSON object with keys: logline, readerPromise, themes (string array), settingRules (string array), characters (array of objects with name, role, goal, conflict, arc), centralConflict, plotArcs (array of objects with name, setup, payoff), continuityConstraints (string array). Make a coherent, commercially readable plan. Preserve the author's premise and constraints.\nBOOK BRIEF:\n${JSON.stringify(brief)}` },
  ], { maxTokens: 1800, temperature: 0.55 });
  const base = parseObject(core.text);
  const count = Math.max(1, Math.min(500, Math.trunc(brief.chapterCount || 1)));
  const chapters: BlueprintChapter[] = [];
  for (let first = 1; first <= count; first += 8) {
    const last = Math.min(count, first + 7);
    const batch = await provider.chat([
      { role: "system", content: "You are a professional story architect. Return valid JSON only. Never write full chapter prose." },
      { role: "user", content: `Using this book brief and high-level story plan, outline chapters ${first} through ${last}. Return exactly a JSON object with a chapters array. Each chapter must have number, workingTitle, purpose, beats (3-5 concise strings), povCharacter (string), continuityNotes (string array). Ensure cause-and-effect progression, escalating stakes, character development, and no contradictions.\nBRIEF:\n${JSON.stringify(brief)}\nSTORY PLAN:\n${JSON.stringify(base)}` },
    ], { maxTokens: 2200, temperature: 0.55 });
    const parsed = parseObject(batch.text);
    if (!Array.isArray(parsed.chapters)) throw new Error(`The model did not return a chapter outline for chapters ${first}-${last}. No partial blueprint was saved.`);
    for (const item of parsed.chapters) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const number = Number(row.number);
      if (!Number.isInteger(number) || number < first || number > last) continue;
      chapters.push({
        number,
        workingTitle: typeof row.workingTitle === "string" ? row.workingTitle : `Chapter ${number}`,
        purpose: typeof row.purpose === "string" ? row.purpose : "",
        beats: stringArray(row.beats),
        povCharacter: typeof row.povCharacter === "string" ? row.povCharacter : undefined,
        continuityNotes: stringArray(row.continuityNotes),
      });
    }
    const received = new Set(chapters.map((chapter) => chapter.number));
    for (let number = first; number <= last; number++) {
      if (!received.has(number)) throw new Error(`The outline is missing chapter ${number}. No partial blueprint was saved.`);
    }
  }
  const characters = Array.isArray(base.characters) ? base.characters.filter((item) => item && typeof item === "object") as StoryBlueprint["characters"] : [];
  const plotArcs = Array.isArray(base.plotArcs) ? base.plotArcs.filter((item) => item && typeof item === "object") as StoryBlueprint["plotArcs"] : [];
  return {
    bookTitle: brief.title.trim(),
    logline: typeof base.logline === "string" ? base.logline : "",
    readerPromise: typeof base.readerPromise === "string" ? base.readerPromise : "",
    themes: stringArray(base.themes),
    settingRules: stringArray(base.settingRules),
    characters,
    centralConflict: typeof base.centralConflict === "string" ? base.centralConflict : brief.premise,
    plotArcs,
    chapters: chapters.sort((a, b) => a.number - b.number),
    continuityConstraints: stringArray(base.continuityConstraints),
  };
}
