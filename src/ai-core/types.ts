/** Core domain types for Twizted Studio's book-level AI workflow.
 * These types describe persisted workflow data; they do not perform model inference.
 */
export type BookBrief = {
  title: string;
  genre?: string;
  chapterCount?: number;
  wordsPerChapter?: number;
  premise: string;
  tone?: string;
  pointOfView?: string;
  audience?: string;
  themes?: string[];
  setting?: string;
  cast?: Array<{ name: string; role?: string; description?: string }>;
  endingPreference?: string;
  contentBoundaries?: string[];
};

export type BlueprintChapter = {
  number: number;
  workingTitle: string;
  purpose: string;
  beats: string[];
  povCharacter?: string;
  continuityNotes: string[];
};

export type StoryBlueprint = {
  bookTitle: string;
  logline: string;
  readerPromise: string;
  themes: string[];
  settingRules: string[];
  characters: Array<{ name: string; role: string; goal: string; conflict: string; arc: string }>;
  centralConflict: string;
  plotArcs: Array<{ name: string; setup: string; payoff: string }>;
  chapters: BlueprintChapter[];
  continuityConstraints: string[];
};

export type GenerationJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type RevisionStatus = "pending" | "approved" | "rejected" | "superseded";

export type RevisionCandidate = {
  id: number;
  bookId: number;
  label: string;
  scope: "whole_book" | "chapter_range" | "chapter" | "scene";
  request: string;
  baseVersionId?: number;
  candidateContent: string;
  changeSummary: string;
  status: RevisionStatus;
};

export type BriefIssue = { field: keyof BookBrief; message: string };

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

export function validateBrief(brief: BookBrief): BriefIssue[] {
  const issues: BriefIssue[] = [];
  if (!brief.title.trim()) issues.push({ field: "title", message: "Add a working title." });
  if (!brief.premise.trim()) issues.push({ field: "premise", message: "Describe the central story idea." });
  if (brief.chapterCount !== undefined && (!Number.isInteger(brief.chapterCount) || brief.chapterCount < 1 || brief.chapterCount > 500)) {
    issues.push({ field: "chapterCount", message: "Chapter count must be a whole number from 1 to 500." });
  }
  if (brief.wordsPerChapter !== undefined && (!Number.isInteger(brief.wordsPerChapter) || brief.wordsPerChapter < 100 || brief.wordsPerChapter > 30000)) {
    issues.push({ field: "wordsPerChapter", message: "Target length must be from 100 to 30,000 words per chapter." });
  }
  if (brief.title.length > 180) issues.push({ field: "title", message: "Keep the title under 180 characters." });
  if (brief.premise.length > 20000) issues.push({ field: "premise", message: "Keep the premise under 20,000 characters." });
  return issues;
}

export function createEmptyBlueprint(brief: BookBrief): StoryBlueprint {
  const count = Math.max(1, Math.min(500, Math.trunc(brief.chapterCount || 1)));
  return {
    bookTitle: brief.title.trim(),
    logline: "",
    readerPromise: "",
    themes: brief.themes ?? [],
    settingRules: brief.setting?.trim() ? [brief.setting.trim()] : [],
    characters: (brief.cast ?? []).map((person) => ({
      name: person.name,
      role: person.role ?? "Unspecified",
      goal: "",
      conflict: person.description ?? "",
      arc: "",
    })),
    centralConflict: brief.premise.trim(),
    plotArcs: [],
    chapters: Array.from({ length: count }, (_, index) => ({
      number: index + 1,
      workingTitle: `Chapter ${index + 1}`,
      purpose: "",
      beats: [],
      continuityNotes: [],
    })),
    continuityConstraints: brief.contentBoundaries ?? [],
  };
}

export function buildGenerationInput(brief: BookBrief, blueprint: StoryBlueprint, chapterNumbers: number[]) {
  const allowed = new Set(blueprint.chapters.map((chapter) => chapter.number));
  const selected = [...new Set(chapterNumbers)].filter((number) => allowed.has(number)).sort((a, b) => a - b);
  return {
    brief,
    blueprint,
    chapterNumbers: selected,
    targetWordsPerChapter: brief.wordsPerChapter ?? 2000,
    createdAt: new Date().toISOString(),
  };
}
