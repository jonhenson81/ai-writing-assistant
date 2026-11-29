import { validateBrief, createEmptyBlueprint, buildGenerationInput, countWords } from "./types";
import type { BookBrief, BlueprintChapter, StoryBlueprint } from "./types";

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
      { role: "user", content: `Using this book brief and high-level story plan, outline chapters ${first} through ${last}. Return exactly a JSON object with a chapters array. Each chapter must have number, workingTitle, purpose, beats (3-5 concise strings), povCharacter (string), continuityNotes (string array). Ensure cause-and-effect progression, escalating stakes, character development, and no contradictions.\nBRIEF:\n${JSON.stringify(brief)}\nSTORY PLAN:\n${JSON.stringify(base)}\nPREVIOUS OUTLINE CHAPTERS (avoid repeating beats; build on consequences):\n${JSON.stringify(chapters.map(({number,workingTitle,purpose,beats})=>({number,workingTitle,purpose,beats}))) }` },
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


/** Draft one chapter at a time and keep it separate from the approved manuscript. */
export async function generateChapterDraft(
  provider: ChatProvider,
  brief: BookBrief,
  blueprint: StoryBlueprint,
  chapterNumber: number,
  previousChapterEnd = "",
): Promise<{ title: string; body: string; wordCount: number; targetWords: number; meetsTarget: boolean }> {
  const chapter = blueprint.chapters.find((item) => item.number === chapterNumber);
  if (!chapter) throw new Error("That chapter is not present in the saved story blueprint.");
  const targetWords = brief.wordsPerChapter ?? 2000;
  const instructions = `Write Chapter ${chapter.number} of the novel "${brief.title}". Target approximately ${targetWords} words. Use ${brief.pointOfView ?? "the established point of view"} and the requested ${brief.tone ?? "consistent"} tone. Do not summarize or outline: write immersive, polished chapter prose with dialogue, scene movement, emotional development, and a compelling ending beat. Follow the chapter plan and established canon. Do not invent contradictions.\nCHAPTER PLAN:\n${JSON.stringify(chapter)}\nBOOK BRIEF:\n${JSON.stringify(brief)}\nSTORY CANON:\n${JSON.stringify({ characters: blueprint.characters, continuityConstraints: blueprint.continuityConstraints, centralConflict: blueprint.centralConflict })}\nPREVIOUS CHAPTER END (continuity reference):\n${previousChapterEnd.slice(-1800)}`;
  const first = await provider.chat([
    { role: "system", content: "You are a professional novelist drafting publication-quality fiction. Write prose only. Do not include analysis, word counts, or a chapter outline." },
    { role: "user", content: instructions },
  ], { maxTokens: Math.min(3000, Math.max(900, Math.round(targetWords * 1.35))), temperature: 0.78 });
  let body = first.text.trim();
  for (let pass = 0; pass < 5 && countWords(body) < targetWords * 0.9; pass++) {
    const continuation = await provider.chat([
      { role: "system", content: "Continue the existing novel chapter seamlessly. Write prose only. Do not repeat prior paragraphs or add an explanation." },
      { role: "user", content: `Continue this chapter toward a total length of about ${targetWords} words. Do not repeat or paraphrase existing scenes. Continue from the exact ending, advance the planned events, and keep the same POV and tense. Do not add a chapter heading.\nCHAPTER PLAN: ${JSON.stringify(chapter)}\nOPENING (continuity reference only; do not repeat):\n${body.slice(0,500)}\nCURRENT ENDING:\n${body.slice(-3200)}` },
    ], { maxTokens: 1200, temperature: 0.78 });
    const extra = continuation.text.trim();
    if (!extra) break;
    body = body + "\n\n" + extra;
  }
  if (!body) throw new Error("The model returned an empty chapter draft.");
  return {
    title: chapter.workingTitle,
    body,
    wordCount: countWords(body),
    targetWords,
    meetsTarget: countWords(body) >= targetWords * 0.9,
  };
}

export type RevisionSection = { number: number; title: string; body: string };

/** Rewrites bounded chapter sections independently; callers must store the result as a pending candidate. */
export async function reviseBookSections(
  provider: ChatProvider,
  brief: BookBrief,
  blueprint: StoryBlueprint | null,
  sections: RevisionSection[],
  direction: string,
): Promise<string> {
  if (!direction.trim()) throw new Error("Describe the direction for the revision.");
  if (!sections.length) throw new Error("There is no manuscript content to revise.");
  const revised: string[] = [];
  for (const section of sections) {
    if (!section.body.trim()) continue;
    const result = await provider.chat([
      { role: "system", content: "You are a meticulous developmental editor and novelist. Rewrite the supplied chapter to fulfill the writer's revision direction. Preserve the chapter's core events and established canon unless the writer explicitly asks to change them. Write polished chapter prose only." },
      { role: "user", content: `Apply this revision direction across the book: ${direction}\n\nRevise chapter ${section.number}: ${section.title}. Maintain continuity with the book brief and story canon. Keep approximately the same chapter length unless the requested changes require otherwise. Do not summarize. Return only the complete revised chapter.\nBOOK BRIEF:\n${JSON.stringify(brief)}\nSTORY CANON:\n${JSON.stringify(blueprint ? { characters: blueprint.characters, continuityConstraints: blueprint.continuityConstraints, plotArcs: blueprint.plotArcs } : {})}\nCURRENT CHAPTER:\n${section.body}` },
    ], { maxTokens: 3000, temperature: 0.68 });
    const body = result.text.trim();
    if (!body) throw new Error(`The model returned an empty revision for chapter ${section.number}. No candidate was saved.`);
    revised.push(`Chapter ${section.number}: ${section.title}\n\n${body}`);
  }
  if (!revised.length) throw new Error("No chapter content was available to revise.");
  return revised.join("\n\n");
}
