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

function compactBrief(brief: BookBrief) {
  return {
    ...brief,
    premise: brief.premise.slice(0, 3200),
    tone: brief.tone?.slice(0, 300),
    setting: brief.setting?.slice(0, 900),
    themes: brief.themes?.slice(0, 12),
    cast: brief.cast?.slice(0, 12).map((person) => ({ name: person.name, role: person.role?.slice(0, 120), description: person.description?.slice(0, 200) })),
    endingPreference: brief.endingPreference?.slice(0, 500),
    contentBoundaries: brief.contentBoundaries?.slice(0, 12).map((item) => item.slice(0, 180)),
  };
}

function compactCanon(blueprint: StoryBlueprint | null) {
  if (!blueprint) return {};
  return {
    logline: blueprint.logline.slice(0, 500),
    themes: blueprint.themes.slice(0, 12),
    characters: blueprint.characters.slice(0, 8).map((person) => ({
      name: person.name,
      role: person.role.slice(0, 120),
      goal: person.goal.slice(0, 180),
      conflict: person.conflict.slice(0, 180),
      arc: person.arc.slice(0, 180),
    })),
    centralConflict: blueprint.centralConflict.slice(0, 500),
    plotArcs: blueprint.plotArcs.slice(0, 6).map((arc) => ({ name: arc.name.slice(0, 100), setup: arc.setup.slice(0, 180), payoff: arc.payoff.slice(0, 180) })),
    continuityConstraints: blueprint.continuityConstraints.slice(0, 12).map((item) => item.slice(0, 180)),
  };
}

function splitTextIntoChunks(text: string, maxWords = 650): string[] {
  const paragraphs = text.split(/\n\s*\n/u).map((part) => part.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current: string[] = [];
  let currentWords = 0;
  const flush = () => {
    if (current.length) chunks.push(current.join("\n\n"));
    current = [];
    currentWords = 0;
  };
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/u);
    const pieces: string[] = [];
    for (let offset = 0; offset < words.length; offset += maxWords) {
      pieces.push(words.slice(offset, offset + maxWords).join(" "));
    }
    for (const piece of pieces) {
      const size = piece.split(/\s+/u).length;
      if (currentWords && currentWords + size > maxWords) flush();
      current.push(piece);
      currentWords += size;
    }
  }
  flush();
  return chunks;
}

/** Uses real local inference to build the book plan in small, retryable chapter batches. */
export async function generateStoryBlueprint(provider: ChatProvider, brief: BookBrief): Promise<StoryBlueprint> {
  const issues = validateBrief(brief);
  if (issues.length) throw new Error(issues.map((issue) => issue.message).join(" "));
  const core = await provider.chat([
    { role: "system", content: "You are a professional developmental editor and story architect. Return valid JSON only. Do not write chapter prose." },
    { role: "user", content: `Create the high-level story blueprint for this book. Return exactly one JSON object with keys: logline, readerPromise, themes (string array), settingRules (string array), characters (array of objects with name, role, goal, conflict, arc), centralConflict, plotArcs (array of objects with name, setup, payoff), continuityConstraints (string array). Make a coherent, commercially readable plan. Preserve the author's premise and constraints.\nBOOK BRIEF:\n${JSON.stringify(compactBrief(brief))}` },
  ], { maxTokens: 1800, temperature: 0.55 });
  const base = parseObject(core.text);
  const corePlan = {
    logline: typeof base.logline === "string" ? base.logline.slice(0, 500) : "",
    readerPromise: typeof base.readerPromise === "string" ? base.readerPromise.slice(0, 500) : "",
    themes: stringArray(base.themes).slice(0, 12),
    settingRules: stringArray(base.settingRules).slice(0, 12),
    characters: Array.isArray(base.characters) ? base.characters.slice(0, 16) : [],
    centralConflict: typeof base.centralConflict === "string" ? base.centralConflict.slice(0, 600) : "",
    plotArcs: Array.isArray(base.plotArcs) ? base.plotArcs.slice(0, 8) : [],
    continuityConstraints: stringArray(base.continuityConstraints).slice(0, 16),
  };
  const count = Math.max(1, Math.min(500, Math.trunc(brief.chapterCount || 1)));
  const chapters: BlueprintChapter[] = [];
  for (let first = 1; first <= count; first += 8) {
    const last = Math.min(count, first + 7);
    const batch = await provider.chat([
      { role: "system", content: "You are a professional story architect. Return valid JSON only. Never write full chapter prose." },
      { role: "user", content: `Using this book brief and high-level story plan, outline chapters ${first} through ${last}. Return exactly a JSON object with a chapters array. Each chapter must have number, workingTitle, purpose, beats (3-5 concise strings), povCharacter (string), continuityNotes (string array). Ensure cause-and-effect progression, escalating stakes, character development, and no contradictions.\nBRIEF:\n${JSON.stringify(compactBrief(brief))}\nSTORY PLAN:\n${JSON.stringify(corePlan)}\nPREVIOUS OUTLINE CHAPTERS (avoid repeating beats; build on consequences):\n${JSON.stringify(chapters.slice(-8).map(({number,workingTitle,purpose,beats})=>({number,workingTitle,purpose,beats:beats.slice(0,4)})))}` },
    ], { maxTokens: 1800, temperature: 0.55 });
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
  const instructions = `Write Chapter ${chapter.number} of the novel "${brief.title}". Target approximately ${targetWords} words. Use ${brief.pointOfView ?? "the established point of view"} and the requested ${brief.tone ?? "consistent"} tone. Do not summarize or outline: write immersive, polished chapter prose with dialogue, scene movement, emotional development, and a compelling ending beat. Follow the chapter plan and established canon. Do not invent contradictions.\nCHAPTER PLAN:\n${JSON.stringify(chapter)}\nBOOK BRIEF:\n${JSON.stringify(compactBrief(brief))}\nSTORY CANON:\n${JSON.stringify(compactCanon(blueprint))}\nPREVIOUS CHAPTER END (continuity reference):\n${previousChapterEnd.slice(-1800)}`;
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
  const briefContext = JSON.stringify(compactBrief(brief));
  const canonContext = JSON.stringify(compactCanon(blueprint));
  for (const section of sections) {
    if (!section.body.trim()) continue;
    const chunks = splitTextIntoChunks(section.body, 600);
    const revisedChunks: string[] = [];
    for (let index = 0; index < chunks.length; index++) {
      const source = chunks[index];
      const previous = revisedChunks[revisedChunks.length - 1] ?? "";
      const result = await provider.chat([
        { role: "system", content: "You are a meticulous developmental editor and novelist. Rewrite only the supplied chapter passage to fulfill the writer's revision direction. Preserve established canon, POV, tense, scene order, and approximate passage length. Write polished prose only; do not add headings or commentary." },
        { role: "user", content: `Apply this book-wide revision direction: ${direction}
Chapter ${section.number}: ${section.title}
Passage ${index + 1} of ${chunks.length}. Keep this passage close to its current length (about ${countWords(source)} words). Do not summarize, skip events, or repeat the previous passage. Continue smoothly from the revised passage ending when one is supplied.
BOOK BRIEF: ${briefContext}
STORY CANON: ${canonContext}
PREVIOUS REVISED PASSAGE ENDING (continuity only): ${previous.slice(-900)}
CURRENT PASSAGE TO REWRITE:
${source}` },
      ], { maxTokens: 1500, temperature: 0.66 });
      const body = result.text.trim();
      if (!body) throw new Error(`The model returned an empty revision for chapter ${section.number}, passage ${index + 1}. No candidate was saved.`);
      revisedChunks.push(body);
    }
    revised.push(`Chapter ${section.number}: ${section.title}\n\n${revisedChunks.join("\n\n")}`);
  }
  if (!revised.length) throw new Error("No chapter content was available to revise.");
  return revised.join("\n\n");
}

export type ContinuitySeverity = "critical" | "warning" | "note";
export type ContinuityFinding = {
  severity: ContinuitySeverity;
  category: string;
  chapters: number[];
  evidence: string;
  explanation: string;
  suggestedCheck: string;
};
export type ContinuityReview = {
  findings: ContinuityFinding[];
  consistentDetails: string[];
  reviewLimitations: string[];
};

/**
 * Reviews saved chapter drafts against one another and approved story canon.
 * Findings are suggestions for the author to verify, never automatic canon changes.
 */
export async function reviewManuscriptContinuity(
  provider: ChatProvider,
  brief: BookBrief,
  blueprint: StoryBlueprint | null,
  chapters: RevisionSection[],
): Promise<ContinuityReview> {
  if (chapters.length < 2) throw new Error("Continuity review needs at least two chapters.");
  const ordered = [...chapters]
    .filter((chapter) => chapter.body.trim())
    .sort((a, b) => a.number - b.number);
  if (ordered.length < 2) throw new Error("Continuity review needs at least two non-empty chapters.");
  const seen = new Set<number>();
  for (const chapter of ordered) {
    if (!Number.isInteger(chapter.number) || chapter.number < 1 || seen.has(chapter.number)) {
      throw new Error("Chapter numbers must be unique positive integers before continuity review.");
    }
    seen.add(chapter.number);
  }

  const findings: ContinuityFinding[] = [];
  const consistentDetails: string[] = [];
  const reviewLimitations: string[] = [];
  const briefContext = JSON.stringify(compactBrief(brief));
  const canonContext = JSON.stringify(compactCanon(blueprint));

  // Small batches keep local-model prompts bounded and preserve chapter-level evidence.
  for (let offset = 0; offset < ordered.length; offset += 3) {
    const batch = ordered.slice(offset, offset + 3).map((chapter) => ({
      number: chapter.number,
      title: chapter.title.slice(0, 160),
      excerpt: chapter.body.slice(0, 4200),
      ending: chapter.body.slice(-1400),
    }));
    const response = await provider.chat([
      {
        role: "system",
        content: "You are a careful fiction continuity editor. Compare only the supplied text and canon. Do not invent contradictions or infer facts that are not stated. Return valid JSON only.",
      },
      {
        role: "user",
        content: `Review these manuscript chapters for continuity against the book brief and approved story canon. Look for character names, traits and relationships; chronology and ages; locations; injuries and possessions; POV and tense shifts; world rules; repeated or abandoned plot threads; and contradictions between chapter events. Distinguish a confirmed contradiction from an ambiguity or possible issue. If evidence is insufficient, do not report a finding. Return one JSON object with keys: findings (array of objects with severity critical|warning|note, category, chapters [chapter numbers], evidence (short exact snippets or precise paraphrases), explanation, suggestedCheck), consistentDetails (string array), reviewLimitations (string array). Do not rewrite prose and do not change canon.\nBRIEF: ${briefContext}\nCANON: ${canonContext}\nCHAPTERS: ${JSON.stringify(batch)}`,
      },
    ], { maxTokens: 1100, temperature: 0.2 });

    const parsed = parseObject(response.text);
    if (Array.isArray(parsed.findings)) {
      for (const item of parsed.findings) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const severity = row.severity;
        if (severity !== "critical" && severity !== "warning" && severity !== "note") continue;
        const chapterNumbers = Array.isArray(row.chapters)
          ? row.chapters.map(Number).filter((number) => batch.some((chapter) => chapter.number === number))
          : [];
        findings.push({
          severity,
          category: typeof row.category === "string" ? row.category.slice(0, 100) : "Continuity",
          chapters: [...new Set(chapterNumbers)],
          evidence: typeof row.evidence === "string" ? row.evidence.slice(0, 700) : "",
          explanation: typeof row.explanation === "string" ? row.explanation.slice(0, 700) : "",
          suggestedCheck: typeof row.suggestedCheck === "string" ? row.suggestedCheck.slice(0, 500) : "",
        });
      }
    } else {
      reviewLimitations.push(`The model did not return structured findings for chapters ${batch[0].number}–${batch[batch.length - 1].number}.`);
    }
    consistentDetails.push(...stringArray(parsed.consistentDetails).slice(0, 8).map((value) => value.slice(0, 240)));
    reviewLimitations.push(...stringArray(parsed.reviewLimitations).slice(0, 5).map((value) => value.slice(0, 240)));
  }

  const uniqueFindings = new Map<string, ContinuityFinding>();
  for (const finding of findings) {
    const key = [finding.severity, finding.category, finding.chapters.join(","), finding.evidence].join("|");
    if (!uniqueFindings.has(key)) uniqueFindings.set(key, finding);
  }
  return {
    findings: [...uniqueFindings.values()],
    consistentDetails: [...new Set(consistentDetails)],
    reviewLimitations: [...new Set(reviewLimitations)],
  };
}
