import type { ReviewDraft } from '../../shared/contracts/review-drafts.ts';
import {
  findingCategoryLabels,
  type ReviewFinding,
} from '../../shared/contracts/review-findings.ts';

// The feedback on a local branch as a message for the AI session that wrote the code.
export function reviewPrompt(
  branch: string,
  drafts: readonly Pick<ReviewDraft, 'path' | 'side' | 'startLine' | 'line' | 'body'>[],
  findings: readonly Pick<ReviewFinding, 'category' | 'description' | 'steps'>[],
): string {
  const comments = drafts.map(({ path, side, startLine, line, body }) => {
    const lines = startLine === null ? `${line}` : `${startLine}-${line}`;
    return `${path}:${lines}${side === 'original' ? ' (before the change)' : ''}\n${body}`;
  });
  const problems = findings.map(
    ({ category, description, steps }) =>
      `${findingCategoryLabels[category]}: ${description}${steps ? `\nSteps to reproduce:\n${steps}` : ''}`,
  );
  return [
    `I reviewed your changes on the branch ${branch}. Please address this feedback:`,
    ...[...comments, ...problems].map((item, index) => `${index + 1}. ${item}`),
  ].join('\n\n');
}
