import type { LocalReview } from '../../shared/contracts/local-reviews.ts';
import type { PullRequest } from '../../shared/contracts/pull-requests.ts';
import type { Repository } from '../../shared/contracts/repositories.ts';

export function repositoryName(repository: Repository): string {
  return repository.github
    ? `${repository.github.owner}/${repository.github.name}`
    : repository.name;
}

// "owner/name #12", or only the repository for a branch that isn't a pull request yet.
export function pullRequestLabel(
  pullRequest: Pick<PullRequest, 'local' | 'number'>,
  repository = 'Repository',
): string {
  return pullRequest.local ? repository : `${repository} #${pullRequest.number}`;
}

// Where a local review's branch is.
export function localPlace(local: LocalReview): string {
  if (local.missing) return 'Branch deleted';
  return local.folder ?? 'Not checked out';
}
