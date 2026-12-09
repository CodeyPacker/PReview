import { homedir } from 'node:os';
import { sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { PullRequest, ReviewState } from '../../../shared/contracts/pull-requests.ts';
import { transaction } from '../../database/connection.ts';
import type { ProviderPullRequest } from '../../providers/types.ts';
import { adoptLocalReview, localReviewsByBranch } from '../local-reviews/adopt.ts';

interface PullRequestRow {
  id: number;
  repository_id: number;
  number: number;
  title: string;
  draft: number;
  url: string;
  author_login: string | null;
  author_avatar_url: string | null;
  author_is_bot: number;
  head_branch: string;
  head_sha: string;
  base_branch: string;
  created_at: string;
  updated_at: string;
  opened: number;
  has_drafts: number;
  submitted_head_sha: string | null;
  finished_at: string | null;
  agent_ci: 'pending' | 'passed' | 'failed' | null;
  // Null unless it started as a local review. adopted_at is set once it is a pull request.
  adopted_at: string | null;
  branch_sha: string | null;
  merge_base: string | null;
  folder: string | null;
  commit_count: number | null;
  uncommitted_count: number | null;
  missing: number | null;
}

function toLocal(row: PullRequestRow): PullRequest['local'] {
  if (row.adopted_at !== null || row.branch_sha === null || row.merge_base === null) {
    return undefined;
  }
  const home = homedir();
  return {
    folder: row.folder?.startsWith(`${home}${sep}`)
      ? `~${row.folder.slice(home.length)}`
      : row.folder,
    branchSha: row.branch_sha,
    mergeBase: row.merge_base,
    commits: row.commit_count ?? 0,
    uncommittedFiles: row.uncommitted_count ?? 0,
    missing: row.missing === 1,
  };
}

// The latest round decides: a submitted review waits for new commits, then for the next
// round, and a finished one is done. Before a submit, unsent drafts mean feedback is in the
// making. New commits an agent pushed wait for their CI first, and failed CI needs action.
export function reviewStateOf(row: {
  opened: boolean;
  hasDrafts: boolean;
  headSha: string;
  submittedHeadSha: string | null;
  finishedAt: string | null;
  // CI on the head commit, when an agent pushed it.
  agentCi?: 'pending' | 'passed' | 'failed' | null;
}): ReviewState {
  if (row.submittedHeadSha !== null && row.submittedHeadSha !== row.headSha) {
    if (row.agentCi === 'pending') return 'feedback-submitted';
    if (row.agentCi === 'failed') return 'action-required';
    return 'ready-for-rereview';
  }
  if (row.finishedAt !== null) return 'completed';
  if (row.submittedHeadSha !== null) return 'feedback-submitted';
  if (row.hasDrafts) return 'draft-feedback';
  return row.opened ? 'in-progress' : 'needs-review';
}

// The open pull requests of monitored, available repositories, newest activity first.
// Leaves out drafts and automated pull requests where the repository's settings do. Local
// reviews, and the pull requests they became, are always in the list, because the user added
// each one.
export function listPullRequests(db: DatabaseSync): PullRequest[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.repository_id, p.number, p.title, p.draft, p.url, p.author_login,
              p.author_avatar_url, p.author_is_bot, p.head_branch, p.head_sha, p.base_branch, p.created_at,
              p.updated_at, s.pull_request_id IS NOT NULL AS opened,
              EXISTS (SELECT 1 FROM review_drafts d WHERE d.pull_request_id = p.id) AS has_drafts,
              rr.submitted_head_sha, rr.finished_at,
              (SELECT t.ci_status FROM agent_tasks t
               WHERE t.pull_request_id = p.id AND t.pushed_sha = p.head_sha
               ORDER BY t.id DESC LIMIT 1) AS agent_ci,
              l.adopted_at, l.branch_sha, l.merge_base, l.folder, l.commit_count, l.uncommitted_count, l.missing
       FROM pull_requests p
       JOIN repositories r ON r.id = p.repository_id
       LEFT JOIN review_sessions s ON s.pull_request_id = p.id
       LEFT JOIN review_rounds rr ON rr.pull_request_id = p.id
         AND rr.number = (SELECT MAX(number) FROM review_rounds WHERE pull_request_id = p.id)
       LEFT JOIN local_reviews l ON l.pull_request_id = p.id
       WHERE r.status = 'available' AND (
         l.pull_request_id IS NOT NULL OR (
           r.monitored = 1
           AND (r.include_drafts = 1 OR p.draft = 0)
           AND (r.include_automated = 1 OR p.author_is_bot = 0)
         )
       )
       ORDER BY p.updated_at DESC, p.id`,
    )
    .all() as unknown as PullRequestRow[];
  return rows.map((row) => ({
    id: row.id,
    repositoryId: row.repository_id,
    local: toLocal(row),
    number: row.number,
    title: row.title,
    draft: row.draft === 1,
    url: row.url,
    author:
      row.author_login && row.author_avatar_url
        ? {
            login: row.author_login,
            avatarUrl: row.author_avatar_url,
            bot: row.author_is_bot === 1,
          }
        : null,
    headBranch: row.head_branch,
    headSha: row.head_sha,
    baseBranch: row.base_branch,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    opened: row.opened === 1,
    reviewState: reviewStateOf({
      opened: row.opened === 1,
      hasDrafts: row.has_drafts === 1,
      headSha: row.head_sha,
      submittedHeadSha: row.submitted_head_sha,
      finishedAt: row.finished_at,
      agentCi: row.agent_ci,
    }),
  }));
}

// Makes the stored pull requests of one repository match a full listing from the
// provider: updates and adds what is open and deletes what is not. A local review whose branch
// now has a pull request becomes that pull request's review. A pull request PReview just
// created is kept, since the listing can be from before it.
export function replacePullRequests(
  db: DatabaseSync,
  repositoryId: number,
  pullRequests: readonly ProviderPullRequest[],
): void {
  const upsert = db.prepare(`
    INSERT INTO pull_requests
      (repository_id, provider_id, number, title, draft, url, author_login, author_avatar_url,
       author_is_bot, head_branch, head_sha, base_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (repository_id, number) DO UPDATE SET
      provider_id = excluded.provider_id, title = excluded.title, draft = excluded.draft,
      url = excluded.url, author_login = excluded.author_login,
      author_avatar_url = excluded.author_avatar_url, author_is_bot = excluded.author_is_bot,
      head_branch = excluded.head_branch,
      head_sha = excluded.head_sha, base_branch = excluded.base_branch,
      created_at = excluded.created_at, updated_at = excluded.updated_at
  `);
  const prune = db.prepare(`
    DELETE FROM pull_requests
    WHERE repository_id = ? AND number > 0 AND number NOT IN (SELECT value FROM json_each(?))
      AND id NOT IN (
        SELECT pull_request_id FROM local_reviews
        WHERE adopted_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')
      )
  `);

  const stored = db.prepare('SELECT 1 FROM pull_requests WHERE repository_id = ? AND number = ?');

  transaction(db, () => {
    const locals = localReviewsByBranch(db, repositoryId);
    for (const pull of pullRequests) {
      const local = locals.get(pull.headBranch);
      if (local && !stored.get(repositoryId, pull.number)) {
        // The agent still works in the user's folder. A later sync makes the switch.
        if (local.busy) continue;
        adoptLocalReview(db, local.id, pull);
        locals.delete(pull.headBranch);
      }
      upsert.run(
        repositoryId,
        pull.providerId,
        pull.number,
        pull.title,
        Number(pull.draft),
        pull.url,
        pull.author?.login ?? null,
        pull.author?.avatarUrl ?? null,
        Number(pull.author?.bot ?? false),
        pull.headBranch,
        pull.headSha,
        pull.baseBranch,
        pull.createdAt,
        pull.updatedAt,
      );
    }
    prune.run(repositoryId, JSON.stringify(pullRequests.map((pull) => pull.number)));
  });
}
