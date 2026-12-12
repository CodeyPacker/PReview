import { expect, it, vi } from 'vitest';
import type { AskReviewQuestion } from '../../../shared/contracts/review-questions.ts';
import { askReviewQuestion } from './review-question.ts';

const input: AskReviewQuestion = {
  pullRequestId: 1,
  headSha: 'abcdef1',
  mergeBase: 'abcdef0',
  path: 'renamed.ts',
  previousPath: 'original.ts',
  side: 'original',
  first: 2,
  last: 3,
  question: 'What happens here?',
  history: [],
};

it('reads and numbers lines from the requested version of a renamed file', async () => {
  const files = {
    list: vi.fn(),
    getDescription: vi.fn(),
    getDiff: vi.fn().mockResolvedValue({
      original: 'old first\r\nold second\r\nold third',
      modified: 'new first\nnew second\nnew third',
      unavailable: null,
      images: null,
    }),
  };
  const run = vi
    .fn<(prompt: string) => Promise<{ answer: string }>>()
    .mockResolvedValue({ answer: 'An explanation.' });

  await expect(askReviewQuestion(files, run, input)).resolves.toBe('An explanation.');
  expect(files.getDiff).toHaveBeenCalledWith(1, 'abcdef1', 'abcdef0', 'renamed.ts', 'original.ts');
  const prompt = run.mock.calls[0]?.[0];
  expect(prompt).toContain('"path":"original.ts"');
  expect(prompt).toContain('2: old second');
  expect(prompt).toContain('3: old third');
  expect(prompt).not.toContain('new second');
});

it('rejects an out-of-range selection before calling Claude', async () => {
  const files = {
    list: vi.fn(),
    getDescription: vi.fn(),
    getDiff: vi.fn().mockResolvedValue({
      original: 'one line',
      modified: '',
      unavailable: null,
      images: null,
    }),
  };
  const run = vi.fn();
  await expect(askReviewQuestion(files, run, input)).rejects.toThrow(
    'selected lines are unavailable',
  );
  expect(run).not.toHaveBeenCalled();
});

it('answers general PR questions with the description and code from the displayed commits', async () => {
  const file = {
    path: 'a.ts',
    previousPath: null,
    status: 'added' as const,
    blobSha: 'abcdef1',
    additions: 1,
    deletions: 0,
    hunks: null,
  };
  const files = {
    list: vi.fn().mockResolvedValue({ headSha: 'abcdef1', mergeBase: 'abcdef0', files: [file] }),
    getDescription: vi.fn().mockResolvedValue('Adds login.'),
    getDiff: vi.fn().mockResolvedValue({
      original: '',
      modified: 'export const login = true;',
      unavailable: null,
      images: null,
    }),
  };
  const run = vi
    .fn<(prompt: string) => Promise<{ answer: string }>>()
    .mockResolvedValue({ answer: 'Adds login support.' });
  await expect(
    askReviewQuestion(files, run, {
      pullRequestId: 1,
      headSha: 'abcdef1',
      mergeBase: 'abcdef0',
      question: 'What does this do?',
      history: [],
    }),
  ).resolves.toBe('Adds login support.');
  expect(run.mock.calls[0]?.[0]).toContain('Adds login.');
  expect(run.mock.calls[0]?.[0]).toContain('export const login = true;');
  expect(files.getDiff).toHaveBeenCalledWith(1, 'abcdef1', 'abcdef0', 'a.ts', null);
});

it('awards only after a valid answer, never after failed or invalid responses', async () => {
  const files = {
    list: vi.fn(),
    getDescription: vi.fn(),
    getDiff: vi
      .fn()
      .mockResolvedValue({
        original: 'one\ntwo\nthree',
        modified: 'one\ntwo\nthree',
        unavailable: null,
      }),
  };
  const answered = vi.fn();
  await expect(
    askReviewQuestion(files, vi.fn().mockRejectedValue(new Error('offline')), input, answered),
  ).rejects.toThrow('offline');
  await expect(
    askReviewQuestion(files, vi.fn().mockResolvedValue({ answer: '' }), input, answered),
  ).rejects.toThrow();
  expect(answered).not.toHaveBeenCalled();
  await expect(
    askReviewQuestion(files, vi.fn().mockResolvedValue({ answer: 'Explanation' }), input, answered),
  ).resolves.toBe('Explanation');
  expect(answered).toHaveBeenCalledExactlyOnceWith(input);
});
