import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreatePullRequestInput,
  CreatePullRequestResult,
  LocalBranches,
  RemoveLocalReviewResult,
  StartLocalReviewInput,
  StartLocalReviewResult,
  UndoAgentEditsResult,
} from '../../../shared/contracts/local-reviews.ts';
import type { AgentReport } from '../../../shared/contracts/agent-tasks.ts';
import { transaction } from '../../database/connection.ts';
import type { log as appLog } from '../../logging/log.ts';
import { GitHubApiError, GitHubNotConnectedError } from '../../providers/github/client.ts';
import type { RoutingProvider } from '../../providers/routing.ts';
import { recordActivity } from '../agents/activity.ts';
import type { OpenWorktreeResult } from '../agents/worktrees.ts';
import { isGitHubLogin } from '../github/credential-store.ts';
import { updateRepositorySettings } from '../repositories/registry.ts';
import { adoptLocalReview } from './adopt.ts';
import { baseCommit, listLocalBranches } from './branches.ts';
import {
  changedPaths,
  checkouts,
  commitOf,
  copyIndex,
  countChanged,
  git,
  GitError,
  lastChanged,
  restoreFiles,
  snapshotFolder,
  treeOf,
  uncommittedPaths,
} from './git.ts';
import { LocalReader } from './reader.ts';

// How often the branches in the Inbox are checked for new changes.
const POLL_MS = 4_000;
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

export interface LocalReviewsDeps {
  db: DatabaseSync;
  provider: Pick<RoutingProvider, 'accountFor' | 'assign' | 'createPullRequest'>;
  notify: (title: string, body: string) => void;
  log: Pick<typeof appLog, 'warn'>;
}

// A type, not an interface, so node:sqlite's rows can be read as it.
type ReviewRow = {
  id: number;
  repository_id: number;
  head_branch: string;
  base_branch: string;
  head_sha: string;
  ref_key: string;
  branch_sha: string;
  merge_base: string;
  uncommitted_count: number;
  adopted_at: string | null;
  path: string;
  status: string;
  github_owner: string | null;
  github_name: string | null;
};

type EditsRow = {
  task_id: number;
  pull_request_id: number;
  folder: string;
  before_sha: string;
  after_sha: string | null;
  undone_at: string | null;
};

// A branch as it is now.
interface Version {
  folder: string | null;
  // The snapshot with the uncommitted files.
  headSha: string;
  branchSha: string;
  mergeBase: string;
  commits: number;
  uncommitted: number;
}

const rejected = (message: string) => ({ status: 'rejected' as const, message });
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// Reviews of branches on this computer. Each one has a row with the pull requests, whose head
// is a snapshot commit of the branch with its uncommitted files. The snapshots are kept by
// refs under refs/preview, so the user's branches and files are never touched by a review.
// Only an agent the user sends, undoing its edits, and creating the pull request change them.
export class LocalReviews {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  // What each review's branch looked like when it was last read, to skip unchanged ones.
  private readonly fingerprints = new Map<number, string>();
  // The last piece of work on each review. The next one waits for it.
  private readonly queues = new Map<number, Promise<unknown>>();

  constructor(private readonly deps: LocalReviewsDeps) {}

  // Checks the branches now and then every few seconds.
  start(): void {
    this.started = true;
    void this.refreshAll();
  }

  stop(): void {
    this.started = false;
    clearTimeout(this.timer);
  }

  listBranches(): Promise<LocalBranches> {
    return listLocalBranches(this.deps.db, this.deps.log);
  }

  async add({
    repositoryId,
    branch,
    baseBranch,
  }: StartLocalReviewInput): Promise<StartLocalReviewResult> {
    const { db } = this.deps;
    const existing = db
      .prepare('SELECT id FROM pull_requests WHERE repository_id = ? AND head_branch = ?')
      .get(repositoryId, branch) as { id: number } | undefined;
    if (existing) return { status: 'started', pullRequestId: existing.id };
    const repository = db
      .prepare(`SELECT path FROM repositories WHERE id = ? AND status = 'available'`)
      .get(repositoryId) as { path: string } | undefined;
    if (!repository) return rejected('The repository folder is missing.');
    const version = await readVersion(repository.path, branch, baseBranch);
    if (typeof version === 'string') return rejected(version);
    const committed =
      Number(await git(repository.path, ['log', '-1', '--format=%ct', version.branchSha])) * 1000;
    const edited = version.folder
      ? await lastChanged(version.folder, await uncommittedPaths(version.folder))
      : 0;
    const changedAt = new Date(Math.max(committed, edited)).toISOString();
    const key = randomUUID();
    await keepSnapshot(repository.path, key, version.headSha);
    const id = transaction(db, () => {
      const { lowest } = db
        .prepare(
          'SELECT MIN(0, COALESCE(MIN(number), 0)) AS lowest FROM pull_requests WHERE repository_id = ?',
        )
        .get(repositoryId) as { lowest: number };
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO pull_requests
             (repository_id, provider_id, number, title, draft, url, head_branch, head_sha,
              base_branch, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, '', ?, ?, ?, ${NOW}, ?)`,
        )
        .run(
          repositoryId,
          `local:${key}`,
          lowest - 1,
          branch,
          branch,
          version.headSha,
          baseBranch,
          changedAt,
        );
      db.prepare(
        `INSERT INTO local_reviews
           (pull_request_id, ref_key, folder, branch_sha, merge_base, commit_count,
            uncommitted_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        lastInsertRowid,
        key,
        version.folder,
        version.branchSha,
        version.mergeBase,
        version.commits,
        version.uncommitted,
      );
      return Number(lastInsertRowid);
    });
    return { status: 'started', pullRequestId: id };
  }

  // Deletes the review and its snapshots. The branch and its files stay.
  remove(pullRequestId: number): Promise<RemoveLocalReviewResult> {
    return this.inTurn(pullRequestId, async () => {
      const review = this.find(pullRequestId);
      if (!review) return { status: 'removed' };
      if (this.agentBusy(pullRequestId)) return rejected('Stop the agent first.');
      this.deps.db.prepare('DELETE FROM pull_requests WHERE id = ?').run(pullRequestId);
      this.fingerprints.delete(pullRequestId);
      if (review.status === 'available')
        await dropSnapshots(review.path, review.ref_key, new Set());
      return { status: 'removed' };
    });
  }

  isLocal(pullRequestId: number): boolean {
    return this.find(pullRequestId) !== undefined;
  }

  // Reads the review's code from this computer. Undefined for a pull request GitHub answers
  // for. One that started as a local review is still read here at commits GitHub doesn't have.
  async reader(pullRequestId: number, shas: string[] = []): Promise<LocalReader | undefined> {
    const row = this.row(pullRequestId);
    if (!row || row.status !== 'available') return undefined;
    if (row.adopted_at === null) {
      return new LocalReader(row.path, {
        headSha: row.head_sha,
        mergeBase: row.merge_base,
        branchSha: row.branch_sha,
      });
    }
    if (shas.length === 0) return undefined;
    const found = await Promise.all(shas.map((sha) => commitOf(row.path, sha)));
    return found.every(Boolean) ? new LocalReader(row.path, null) : undefined;
  }

  // Reads the branch again. The head only moves when the files differ, so committing them
  // doesn't look like a change. While an agent works, the review stays at what was sent.
  refresh(pullRequestId: number): Promise<void> {
    return this.inTurn(pullRequestId, () => this.read(pullRequestId));
  }

  // The folder for an agent: the one the branch is checked out in. Its files are saved first,
  // so the agent's edits can be undone.
  // Undefined for a pull request, whose agents get a separate copy.
  openFolder(pullRequestId: number, taskId: number): Promise<OpenWorktreeResult | undefined> {
    return this.inTurn(pullRequestId, async () => {
      const review = this.find(pullRequestId);
      if (!review) {
        // A task from before the branch became a pull request now works in the copy.
        this.deps.db.prepare('DELETE FROM local_agent_edits WHERE task_id = ?').run(taskId);
        return undefined;
      }
      if (review.status !== 'available') {
        return { status: 'blocked', reason: 'The repository folder is missing.' };
      }
      const folder = (await checkouts(review.path)).get(review.head_branch);
      if (!folder) {
        return {
          status: 'blocked',
          reason: `${review.head_branch} isn't checked out in any folder. Check it out, then resume the agent.`,
        };
      }
      const { sha } = await snapshotFolder(folder);
      const earlier = this.edits(taskId);
      // A resumed task keeps its first snapshot, unless the files changed while it was stopped.
      // Undoing would then lose those changes too.
      const keep =
        earlier !== undefined &&
        earlier.undone_at === null &&
        (earlier.after_sha === null ||
          (await treeOf(folder, earlier.after_sha)) === (await treeOf(folder, sha)));
      if (!keep) await keepSnapshot(review.path, review.ref_key, sha);
      this.deps.db
        .prepare(
          `INSERT INTO local_agent_edits (task_id, folder, before_sha) VALUES (?, ?, ?)
           ON CONFLICT (task_id) DO UPDATE SET
             folder = excluded.folder, before_sha = excluded.before_sha, after_sha = NULL,
             file_count = 0, undone_at = NULL`,
        )
        .run(taskId, folder, keep ? earlier.before_sha : sha);
      return { status: 'ready', path: folder, ownFolder: true };
    });
  }

  // Saves the files as the agent left them, then brings the review up to date. Does nothing
  // for a task that didn't work in the user's folder.
  async closeFolder(taskId: number): Promise<void> {
    const { db } = this.deps;
    const edits = this.edits(taskId);
    if (!edits || edits.after_sha !== null) return;
    await this.inTurn(edits.pull_request_id, async () => {
      const review = this.row(edits.pull_request_id);
      if (!review) return;
      // On another branch, the difference would be the two branches and not the agent's edits.
      if ((await checkouts(review.path)).get(review.head_branch) !== edits.folder) {
        db.prepare('DELETE FROM local_agent_edits WHERE task_id = ?').run(taskId);
        return;
      }
      const { sha } = await snapshotFolder(edits.folder);
      await keepSnapshot(review.path, review.ref_key, sha);
      db.prepare(
        'UPDATE local_agent_edits SET after_sha = ?, file_count = ? WHERE task_id = ?',
      ).run(sha, await countChanged(review.path, edits.before_sha, sha), taskId);
      await this.read(edits.pull_request_id, true);
    });
  }

  // Tells the user about a finished run. Returns false for a task that didn't work in the
  // user's folder, whose changes have to be pushed.
  finished(taskId: number, report: AgentReport): boolean {
    const { db } = this.deps;
    const row = db
      .prepare(
        `SELECT e.file_count, p.title FROM agent_tasks t
         JOIN pull_requests p ON p.id = t.pull_request_id
         LEFT JOIN local_agent_edits e ON e.task_id = t.id
         WHERE t.id = ? AND (e.task_id IS NOT NULL OR p.number < 0)`,
      )
      .get(taskId) as { file_count: number | null; title: string } | undefined;
    if (!row) return false;
    const files = row.file_count ?? 0;
    recordActivity(db, taskId, {
      kind: 'status',
      summary:
        files > 0
          ? `Changed ${plural(files, 'file')} in your folder. Nothing is committed.`
          : 'No files changed.',
    });
    if (report.tests.some((test) => !test.passed)) {
      recordActivity(db, taskId, { kind: 'error', summary: 'A test failed in the sandbox.' });
    }
    this.deps.notify('The agent finished', `Its edits to "${row.title}" are ready to review.`);
    return true;
  }

  // Puts the files the agent changed back as they were before it started. Refused when one of
  // them changed since, because that change would be lost.
  async undoEdits(taskId: number): Promise<UndoAgentEditsResult> {
    const found = this.edits(taskId);
    if (!found) return rejected('There are no edits to undo.');
    return this.inTurn(found.pull_request_id, async () => {
      const edits = this.edits(taskId);
      const review = this.row(found.pull_request_id);
      if (!edits?.after_sha || edits.undone_at !== null || !review) {
        return rejected('There are no edits to undo.');
      }
      if (this.agentBusy(review.id)) return rejected('Stop the agent first.');
      if ((await checkouts(review.path)).get(review.head_branch) !== edits.folder) {
        return rejected(`Check out ${review.head_branch} in ${edits.folder} first.`);
      }
      const paths = await changedPaths(review.path, edits.before_sha, edits.after_sha);
      const { sha } = await snapshotFolder(edits.folder);
      const since = new Set(await changedPaths(review.path, edits.after_sha, sha));
      const conflicts = paths.filter((path) => since.has(path));
      if (conflicts.length > 0) {
        return rejected(
          `${listPaths(conflicts)} changed after the agent finished. Undoing would lose that.`,
        );
      }
      await restoreFiles(edits.folder, edits.before_sha, paths);
      this.deps.db
        .prepare(`UPDATE local_agent_edits SET undone_at = ${NOW} WHERE task_id = ?`)
        .run(taskId);
      recordActivity(this.deps.db, taskId, {
        kind: 'status',
        summary: `Undid the edits to ${plural(paths.length, 'file')}.`,
      });
      await this.read(review.id);
      return { status: 'undone' };
    });
  }

  // Commits exactly the files the reviewer looked at, pushes the branch and opens its pull
  // request, which takes over the review. Every step can be run again, so trying again after a
  // failure carries on where it stopped.
  createPullRequest(input: CreatePullRequestInput): Promise<CreatePullRequestResult> {
    return this.inTurn(input.pullRequestId, async () => {
      try {
        return await this.publish(input);
      } catch (error) {
        if (error instanceof GitError) return rejected(lastLines(error.message));
        if (error instanceof GitHubNotConnectedError) {
          return rejected('Connect GitHub on the Integrations page first.');
        }
        throw error;
      }
    });
  }

  private async publish(input: CreatePullRequestInput): Promise<CreatePullRequestResult> {
    const { db, provider } = this.deps;
    await this.read(input.pullRequestId);
    let review = this.find(input.pullRequestId);
    if (!review || review.status !== 'available') {
      return rejected('This branch is no longer in the Inbox.');
    }
    if (!review.github_owner || !review.github_name) {
      return rejected('This repository has no GitHub remote.');
    }
    if (this.agentBusy(review.id)) return rejected('Wait for the agent to finish, or stop it.');
    if (review.head_sha !== input.headSha) {
      return rejected('The files changed since you reviewed them. Show the changes first.');
    }
    const repository = `${review.github_owner}/${review.github_name}`;
    const login = provider.accountFor(repository) ?? (await provider.assign(repository));

    const folder = (await checkouts(review.path)).get(review.head_branch) ?? null;
    if (review.head_branch === review.base_branch) {
      if (!input.newBranch) return rejected('Name a new branch for this work.');
      const name = await git(review.path, ['check-ref-format', '--branch', input.newBranch]).catch(
        () => undefined,
      );
      if (!name) return rejected(`${input.newBranch} isn't a valid branch name.`);
      if (await commitOf(review.path, `refs/heads/${name}`)) {
        return rejected(`There is already a branch named ${name}.`);
      }
      if (folder) await git(folder, ['switch', '--quiet', '--no-track', '-c', name]);
      else await git(review.path, ['branch', '--no-track', name, review.branch_sha]);
      db.prepare('UPDATE pull_requests SET head_branch = ?, title = ? WHERE id = ?').run(
        name,
        name,
        review.id,
      );
      review = { ...review, head_branch: name };
    }

    if (review.uncommitted_count > 0) {
      if (!folder) return rejected(`${review.head_branch} isn't checked out in any folder.`);
      if (input.commitMessage.trim() === '') return rejected('Write a commit message.');
      await commitSnapshot(folder, review.head_sha, input.commitMessage.trim());
    }
    const ref = `refs/heads/${review.head_branch}`;
    // The push goes out as the repository's account, like an agent's.
    const account = isGitHubLogin(login)
      ? ['-c', `credential.https://github.com.username=${login}`]
      : [];
    await git(review.path, [
      ...account,
      'push',
      '--quiet',
      '--set-upstream',
      'origin',
      `${ref}:${ref}`,
    ]);

    let pull;
    try {
      pull = await provider.createPullRequest(repository, {
        title: input.title,
        body: input.description,
        headBranch: review.head_branch,
        baseBranch: review.base_branch,
        draft: input.draft,
      });
    } catch (error) {
      if (error instanceof GitHubApiError && [403, 404, 422].includes(error.status)) {
        return rejected(
          `The branch is pushed, but GitHub didn't open the pull request. ${error.detail ?? ''}`.trim(),
        );
      }
      throw error;
    }
    await this.read(review.id);
    const created = pull;
    const { id, repository_id } = review;
    transaction(db, () => {
      // A sync can have seen the pull request first and made the switch.
      if (this.find(id)) adoptLocalReview(db, id, created);
      db.prepare(
        `UPDATE pull_requests SET title = ?, draft = ?, url = ?, author_login = ?,
           author_avatar_url = ?, author_is_bot = ?, head_sha = ?, created_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        created.title,
        Number(created.draft),
        created.url,
        created.author?.login ?? null,
        created.author?.avatarUrl ?? null,
        Number(created.author?.bot ?? false),
        created.headSha,
        created.createdAt,
        created.updatedAt,
        id,
      );
    });
    // The Inbox only follows the pull requests of monitored repositories.
    updateRepositorySettings(db, repository_id, { monitored: true });
    return { status: 'created', number: created.number };
  }

  private async refreshAll(): Promise<void> {
    const rows = this.deps.db
      .prepare(
        `SELECT p.id FROM pull_requests p JOIN repositories r ON r.id = p.repository_id
         WHERE p.number < 0 AND r.status = 'available'`,
      )
      .all() as { id: number }[];
    // A task stopped while it waited for an answer after a restart never closed its folder.
    const left = this.deps.db
      .prepare(
        `SELECT e.task_id FROM local_agent_edits e JOIN agent_tasks t ON t.id = e.task_id
         WHERE e.after_sha IS NULL AND t.status IN ('stopped', 'failed', 'completed')`,
      )
      .all() as { task_id: number }[];
    for (const { task_id } of left) {
      await this.closeFolder(task_id).catch((error: unknown) =>
        this.deps.log.warn('Could not save the edits of an agent', error),
      );
    }
    for (const { id } of rows) {
      if (!this.started) return;
      // A file can change while it is read. The next check gets it.
      await this.refresh(id).catch((error: unknown) =>
        this.deps.log.warn('Could not read a local branch', error),
      );
    }
    if (this.started) this.timer = setTimeout(() => void this.refreshAll(), POLL_MS);
  }

  // Call it in turn. agentDone reads the files even though the agent's task hasn't ended yet.
  private async read(pullRequestId: number, agentDone = false): Promise<void> {
    const { db } = this.deps;
    const review = this.find(pullRequestId);
    if (!review || review.status !== 'available') return;
    if (!agentDone && this.agentWorking(pullRequestId)) return;
    const fingerprint = await fingerprintOf(review);
    if (fingerprint === this.fingerprints.get(pullRequestId)) return;
    const version = await readVersion(review.path, review.head_branch, review.base_branch);
    if (typeof version === 'string') {
      db.prepare('UPDATE local_reviews SET missing = 1 WHERE pull_request_id = ?').run(
        pullRequestId,
      );
      this.fingerprints.set(pullRequestId, fingerprint);
      return;
    }
    const changed =
      version.headSha !== review.head_sha &&
      (await treeOf(review.path, version.headSha)) !== (await treeOf(review.path, review.head_sha));
    if (changed) await keepSnapshot(review.path, review.ref_key, version.headSha);
    transaction(db, () => {
      if (changed) {
        db.prepare(`UPDATE pull_requests SET head_sha = ?, updated_at = ${NOW} WHERE id = ?`).run(
          version.headSha,
          pullRequestId,
        );
      }
      db.prepare(
        `UPDATE local_reviews
         SET folder = ?, branch_sha = ?, merge_base = ?, commit_count = ?, uncommitted_count = ?,
             missing = 0
         WHERE pull_request_id = ?`,
      ).run(
        version.folder,
        version.branchSha,
        version.mergeBase,
        version.commits,
        version.uncommitted,
        pullRequestId,
      );
    });
    this.fingerprints.set(pullRequestId, fingerprint);
    if (changed) await dropSnapshots(review.path, review.ref_key, this.neededSnapshots(review.id));
  }

  // The snapshots something still points at. Git keeps the others for two weeks, which covers
  // a review that is open on one.
  private neededSnapshots(pullRequestId: number): Set<string> {
    const rows = this.deps.db
      .prepare(
        `SELECT head_sha AS sha FROM pull_requests WHERE id = :id
         UNION SELECT head_sha FROM review_drafts WHERE pull_request_id = :id
         UNION SELECT head_sha FROM review_rounds WHERE pull_request_id = :id
         UNION SELECT baseline_sha FROM review_rounds WHERE pull_request_id = :id
         UNION SELECT submitted_head_sha FROM review_rounds WHERE pull_request_id = :id
         UNION SELECT head_sha FROM review_submissions WHERE pull_request_id = :id
         UNION SELECT e.before_sha FROM local_agent_edits e
           JOIN agent_tasks t ON t.id = e.task_id WHERE t.pull_request_id = :id
         UNION SELECT e.after_sha FROM local_agent_edits e
           JOIN agent_tasks t ON t.id = e.task_id WHERE t.pull_request_id = :id`,
      )
      .all({ id: pullRequestId }) as { sha: string | null }[];
    return new Set(rows.flatMap(({ sha }) => (sha === null ? [] : [sha])));
  }

  private inTurn<T>(pullRequestId: number, work: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(pullRequestId) ?? Promise.resolve()).then(work, work);
    const settled = result.catch(() => {});
    this.queues.set(pullRequestId, settled);
    void settled.then(() => {
      if (this.queues.get(pullRequestId) === settled) this.queues.delete(pullRequestId);
    });
    return result;
  }

  private agentBusy(pullRequestId: number): boolean {
    return this.hasTask(pullRequestId, `'queued', 'running', 'waiting'`);
  }

  private agentWorking(pullRequestId: number): boolean {
    return this.hasTask(pullRequestId, `'running', 'waiting'`);
  }

  private hasTask(pullRequestId: number, statuses: string): boolean {
    return (
      this.deps.db
        .prepare(`SELECT 1 FROM agent_tasks WHERE pull_request_id = ? AND status IN (${statuses})`)
        .get(pullRequestId) !== undefined
    );
  }

  private edits(taskId: number): EditsRow | undefined {
    return this.deps.db
      .prepare(
        `SELECT e.*, t.pull_request_id FROM local_agent_edits e
         JOIN agent_tasks t ON t.id = e.task_id WHERE e.task_id = ?`,
      )
      .get(taskId) as EditsRow | undefined;
  }

  // The review while its branch isn't a pull request yet.
  private find(pullRequestId: number): ReviewRow | undefined {
    const row = this.row(pullRequestId);
    return row?.adopted_at === null ? row : undefined;
  }

  private row(pullRequestId: number): ReviewRow | undefined {
    return this.deps.db
      .prepare(
        `SELECT p.id, p.repository_id, p.head_branch, p.base_branch, p.head_sha, l.ref_key,
                l.branch_sha, l.merge_base, l.uncommitted_count, l.adopted_at, r.path, r.status,
                r.github_owner, r.github_name
         FROM pull_requests p
         JOIN local_reviews l ON l.pull_request_id = p.id
         JOIN repositories r ON r.id = p.repository_id
         WHERE p.id = ?`,
      )
      .get(pullRequestId) as ReviewRow | undefined;
  }
}

// Reads a branch with its uncommitted files. Resolves with the reason when it can't be reviewed.
async function readVersion(
  path: string,
  branch: string,
  baseBranch: string,
): Promise<Version | string> {
  const tip = await commitOf(path, `refs/heads/${branch}`);
  if (!tip) return `${branch} is no longer on this computer.`;
  const base = await baseCommit(path, baseBranch);
  if (!base) return `${baseBranch} is no longer in this repository.`;
  const folder = (await checkouts(path)).get(branch) ?? null;
  const { sha, branchSha } = folder ? await snapshotFolder(folder) : { sha: tip, branchSha: tip };
  const mergeBase = await git(path, ['merge-base', base, branchSha]).catch(() => '');
  if (!mergeBase) return `${branch} and ${baseBranch} have no history in common.`;
  return {
    folder,
    headSha: sha,
    branchSha,
    mergeBase,
    commits: Number(await git(path, ['rev-list', '--count', `${mergeBase}..${branchSha}`])),
    uncommitted: await countChanged(path, branchSha, sha),
  };
}

// Changes whenever the branch, its base or an uncommitted file does. Cheaper than a snapshot.
async function fingerprintOf(review: ReviewRow): Promise<string> {
  const folder = (await checkouts(review.path)).get(review.head_branch);
  const paths = folder ? await uncommittedPaths(folder) : [];
  return JSON.stringify([
    folder,
    await commitOf(review.path, `refs/heads/${review.head_branch}`),
    await baseCommit(review.path, review.base_branch),
    paths.length,
    folder && (await fileStamps(folder, paths)),
  ]);
}

async function fileStamps(folder: string, paths: readonly string[]): Promise<string[]> {
  return Promise.all(paths.map(async (path) => `${path}:${await lastChanged(folder, [path])}`));
}

const snapshotRefs = (key: string) => `refs/preview/local/${key}/`;

// A commit on no branch is deleted by Git in time. A ref keeps it.
async function keepSnapshot(path: string, key: string, sha: string): Promise<void> {
  await git(path, ['update-ref', `${snapshotRefs(key)}${sha}`, sha]);
}

async function dropSnapshots(
  path: string,
  key: string,
  needed: ReadonlySet<string>,
): Promise<void> {
  const refs = await git(path, ['for-each-ref', '--format=%(refname)', snapshotRefs(key)]);
  for (const ref of refs.split('\n').filter(Boolean)) {
    if (!needed.has(ref.slice(snapshotRefs(key).length)))
      await git(path, ['update-ref', '-d', ref]);
  }
}

// Commits a snapshot's files to the folder's branch. A file edited after the snapshot stays
// uncommitted. When Git refuses, the user's staged files are put back.
async function commitSnapshot(folder: string, sha: string, message: string): Promise<void> {
  const index = join(await git(folder, ['rev-parse', '--absolute-git-dir']), 'index');
  const backup = `${index}.preview-backup`;
  const staged = existsSync(index);
  if (staged) await copyIndex(index, backup);
  try {
    await git(folder, ['read-tree', '--reset', sha]);
    await git(folder, ['commit', '--quiet', '-m', message]);
    await git(folder, ['update-index', '-q', '--refresh']).catch(() => '');
  } catch (error) {
    if (staged) await copyIndex(backup, index);
    throw error;
  } finally {
    await rm(backup, { force: true });
  }
}

function listPaths(paths: readonly string[]): string {
  const shown = paths.slice(0, 3).join(', ');
  return paths.length > 3 ? `${shown} and ${paths.length - 3} more` : shown;
}

// The end of Git's message, where it says what went wrong. A remote's explanation comes first.
function lastLines(message: string): string {
  const lines = message
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const remote = lines.filter((line) => line.startsWith('remote:') || line.startsWith('!'));
  return (remote.length > 0 ? remote : lines.slice(-3)).join(' ');
}
