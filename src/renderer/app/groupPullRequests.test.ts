import { expect, it } from 'vitest';
import type { PullRequest, ReviewState } from '../../shared/contracts/pull-requests.ts';
import { groupPullRequests } from './groupPullRequests.ts';

function pull(id: number, reviewState: ReviewState): PullRequest {
  return {
    id,
    repositoryId: 1,
    number: id,
    title: `Change ${id}`,
    draft: false,
    url: `https://github.com/octo/app/pull/${id}`,
    author: null,
    headBranch: 'feature',
    headSha: 'abc',
    baseBranch: 'main',
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T00:00:00Z',
    opened: false,
    reviewState,
  };
}

it('puts what needs you first, keeps the order inside a group and skips empty groups', () => {
  const groups = groupPullRequests([
    pull(1, 'completed'),
    pull(2, 'needs-review'),
    pull(3, 'action-required'),
    pull(4, 'needs-review'),
  ]);
  expect(
    groups.map(({ state, pullRequests }) => [state, pullRequests.map(({ id }) => id)]),
  ).toEqual([
    ['action-required', [3]],
    ['needs-review', [2, 4]],
    ['completed', [1]],
  ]);
});
