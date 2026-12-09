import type { PullRequest, ReviewState } from '../../shared/contracts/pull-requests.ts';

export interface PullRequestGroup {
  // Branches that aren't pull requests yet are in one group, whatever their review state.
  state: ReviewState | 'local';
  pullRequests: PullRequest[];
}

// Your own branches come first, then what needs you, then what waits on others.
const groupOrder: readonly PullRequestGroup['state'][] = [
  'local',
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
      pullRequests: pullRequests.filter(
        (pull) => (pull.local ? 'local' : pull.reviewState) === state,
      ),
    }))
    .filter((group) => group.pullRequests.length > 0);
}
