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
