import { expect, it } from 'vitest';
import { reviewPrompt } from './reviewPrompt.ts';

it('lists comments and findings with where they are', () => {
  expect(
    reviewPrompt(
      'feature',
      [
        { path: 'a.ts', side: 'modified', startLine: 2, line: 4, body: 'Rename this' },
        { path: 'b.ts', side: 'original', startLine: null, line: 9, body: 'Keep this' },
      ],
      [{ category: 'bug', description: 'It crashes', steps: 'Open it' }],
    ),
  ).toBe(
    [
      'I reviewed your changes on the branch feature. Please address this feedback:',
      '1. a.ts:2-4\nRename this',
      '2. b.ts:9 (before the change)\nKeep this',
      '3. Bug: It crashes\nSteps to reproduce:\nOpen it',
    ].join('\n\n'),
  );
});
