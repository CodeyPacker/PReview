import type { DatabaseSync } from 'node:sqlite';
import type { ProviderPullRequest } from '../../providers/types.ts';

// Turns a local review into the review of the pull request its branch became, so its comments,
// findings, approvals and rounds carry on. Call it inside a transaction, before the pull
// request is stored.
export function adoptLocalReview(
  db: DatabaseSync,
  pullRequestId: number,
  pull: Pick<ProviderPullRequest, 'providerId' | 'number' | 'headSha'>,
): void {
  const review = db
    .prepare(
      `SELECT p.head_sha, p.provider_id, l.branch_sha, l.uncommitted_count,
              r.github_owner || '/' || r.github_name AS repository
       FROM pull_requests p
       JOIN local_reviews l ON l.pull_request_id = p.id
       JOIN repositories r ON r.id = p.repository_id
       WHERE p.id = ?`,
    )
    .get(pullRequestId) as {
    head_sha: string;
    provider_id: string;
    branch_sha: string;
    uncommitted_count: number;
    repository: string;
  };
  db.prepare('UPDATE pull_requests SET number = ?, provider_id = ? WHERE id = ?').run(
    pull.number,
    pull.providerId,
    pullRequestId,
  );
  db.prepare(
    `UPDATE local_reviews SET adopted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE pull_request_id = ?`,
  ).run(pullRequestId);
  db.prepare(
    `UPDATE tours SET pr_provider_id = ?, pr_number = ?, repository = ? WHERE pr_provider_id = ?`,
  ).run(pull.providerId, pull.number, review.repository.toLowerCase(), review.provider_id);

  // With everything committed, the pull request's commit has the same files as the snapshot the
  // review was on. Pointing the review at that commit keeps it from looking like new changes.
  if (review.uncommitted_count > 0 || review.branch_sha !== pull.headSha) return;
  for (const [table, key, column] of [
    ['review_drafts', 'pull_request_id', 'head_sha'],
    ['review_submissions', 'pull_request_id', 'head_sha'],
    ['review_rounds', 'pull_request_id', 'head_sha'],
    ['review_rounds', 'pull_request_id', 'baseline_sha'],
    ['review_rounds', 'pull_request_id', 'submitted_head_sha'],
    ['tours', 'pr_provider_id', 'head_sha'],
  ] as const) {
    db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? AND ${column} = ?`).run(
      pull.headSha,
      key === 'pr_provider_id' ? pull.providerId : pullRequestId,
      review.head_sha,
    );
  }
}

// The repository's local reviews by branch. busy: an agent is working in the branch's folder.
export function localReviewsByBranch(
  db: DatabaseSync,
  repositoryId: number,
): Map<string, { id: number; busy: boolean }> {
  const rows = db
    .prepare(
      `SELECT p.id, p.head_branch, EXISTS (
         SELECT 1 FROM agent_tasks t
         WHERE t.pull_request_id = p.id AND t.status IN ('queued', 'running', 'waiting')
       ) AS busy
       FROM pull_requests p WHERE p.repository_id = ? AND p.number < 0`,
    )
    .all(repositoryId) as { id: number; head_branch: string; busy: number }[];
  return new Map(rows.map((row) => [row.head_branch, { id: row.id, busy: row.busy === 1 }]));
}
