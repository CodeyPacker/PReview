import type { PullRequest, ReviewState } from '../../shared/contracts/pull-requests.ts';

export interface PullRequestGroup {
  state: ReviewState;
  pullRequests: PullRequest[];
}

// What needs you comes first, then what waits on others.
const groupOrder: readonly ReviewState[] = [
  'action-required',
  'ready-for-rereview',
  'in-progress',
  'draft-feedback',
  'needs-review',
  'feedback-submitted',
  'completed',
];

// Groups pull requests by review state. Keeps their order inside a group and leaves out empty
// groups.
export function groupPullRequests(pullRequests: readonly PullRequest[]): PullRequestGroup[] {
  return groupOrder
    .map((state) => ({
      state,
      pullRequests: pullRequests.filter((pull) => pull.reviewState === state),
    }))
    .filter((group) => group.pullRequests.length > 0);
}
