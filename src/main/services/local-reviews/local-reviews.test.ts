import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../database/connection.ts';
import { migrate } from '../../database/migrate.ts';
import { GitHubApiError } from '../../providers/github/client.ts';
import type { GitProvider, NewPullRequest, ProviderPullRequest } from '../../providers/types.ts';
import { listAgentTasks } from '../agents/activity.ts';
import { loadTaskContext } from '../agents/context.ts';
import { createReviewDraft, listReviewDrafts } from '../pull-requests/drafts.ts';
import { PullRequestFiles } from '../pull-requests/files.ts';
import { PullRequestReviews } from '../pull-requests/reviews.ts';
import { syncReviewRounds } from '../pull-requests/rounds.ts';
import { listPullRequests, replacePullRequests } from '../pull-requests/store.ts';
import { snapshotFolder } from './git.ts';
import { LocalReviews } from './local-reviews.ts';

let dir: string;
let folder: string;
let db: ReturnType<typeof openDatabase>;
let repositoryId: number;
let local: LocalReviews;
let files: PullRequestFiles;
let reviews: PullRequestReviews;

const createPullRequest = vi.fn<GitProvider['createPullRequest']>();
const notify = vi.fn();
// A local review must never ask GitHub, so nothing else is here to call.
const provider = {} as GitProvider;

const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: folder,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
const write = (path: string, text: string) => writeFileSync(join(folder, path), text);
const read = (path: string) => readFileSync(join(folder, path), 'utf8');

// The service commits as the user. CI machines have no Git identity, so give it one.
for (const role of ['AUTHOR', 'COMMITTER']) {
  process.env[`GIT_${role}_NAME`] = 'Test';
  process.env[`GIT_${role}_EMAIL`] = 'test@example.com';
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'preview-local-')));
  folder = join(dir, 'app');
  const origin = join(dir, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, folder], { stdio: 'ignore' });
  git('checkout', '-q', '-B', 'main');
  write('.gitignore', 'ignored.txt\n');
  write('a.txt', 'one\ntwo\nthree\n');
  write('gone.txt', 'old\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  git('push', '-q', 'origin', 'main');
  git('switch', '-qc', 'feature');
  write('b.txt', 'committed\n');
  git('add', '.');
  git('commit', '-qm', 'add b');
  // One staged change, one unstaged, one new file and one deleted.
  write('a.txt', 'one\nTWO\nthree\n');
  git('add', 'a.txt');
  write('b.txt', 'committed\nmore\n');
  write('new file.txt', 'new\n');
  write('ignored.txt', 'secret\n');
  rmSync(join(folder, 'gone.txt'));

  db = openDatabase(':memory:');
  migrate(db);
  repositoryId = Number(
    db
      .prepare(
        `INSERT INTO repositories (path, name, status, github_owner, github_name) VALUES (?, 'app', 'available', 'o', 'app')`,
      )
      .run(folder).lastInsertRowid,
  );
  createPullRequest.mockReset();
  notify.mockReset();
  const log = { warn: vi.fn() };
  local = new LocalReviews({
    db,
    provider: {
      accountFor: () => 'octo',
      assign: () => Promise.resolve('octo'),
      createPullRequest,
    },
    notify,
    log,
  });
  files = new PullRequestFiles({ db, provider, local });
  reviews = new PullRequestReviews({ db, provider, local, notify, log });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function start(branch = 'feature', baseBranch = 'main'): Promise<number> {
  const result = await local.add({ repositoryId, branch, baseBranch });
  if (result.status !== 'started') throw new Error(result.message);
  return result.pullRequestId;
}

const stored = (id: number) => listPullRequests(db).find((pull) => pull.id === id)!;

// Leaves a comment on the review and sends it to the agent.
async function sendToAgent(id: number): Promise<number> {
  const { headSha, mergeBase } = await files.list(id);
  syncReviewRounds(db, id, headSha);
  const [draft] = createReviewDraft(db, {
    pullRequestId: id,
    headSha,
    mergeBase,
    path: 'a.txt',
    side: 'modified',
    startLine: null,
    line: 2,
    body: 'Fix this',
    category: null,
  });
  const result = await reviews.submit({
    pullRequestId: id,
    headSha,
    mergeBase,
    draftIds: [draft!.id],
    findingIds: [],
    verdict: 'comment',
    body: 'Please fix',
    sendToAgent: true,
  });
  expect(result).toEqual({ status: 'submitted' });
  const taskId = listAgentTasks(db)[0]!.id;
  db.prepare(`UPDATE agent_tasks SET status = 'running' WHERE id = ?`).run(taskId);
  return taskId;
}

const endTask = (taskId: number) =>
  db.prepare(`UPDATE agent_tasks SET status = 'completed' WHERE id = ?`).run(taskId);

const opened = (pull: NewPullRequest): ProviderPullRequest => ({
  provider: 'github',
  providerId: '99',
  number: 7,
  title: pull.title,
  draft: pull.draft,
  url: 'https://github.com/o/app/pull/7',
  author: { login: 'octo', avatarUrl: 'https://example.com/a.png', bot: false },
  headBranch: pull.headBranch,
  headSha: execFileSync('git', ['rev-parse', pull.headBranch], {
    cwd: join(dir, 'origin.git'),
    encoding: 'utf8',
  }).trim(),
  baseBranch: pull.baseBranch,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('listing branches', () => {
  it('lists branches with changes that are not in the Inbox', async () => {
    git('branch', 'same-as-main', 'main');
    const { branches, bases } = await local.listBranches();
    expect(branches).toEqual([
      expect.objectContaining({
        branch: 'feature',
        baseBranch: 'main',
        commits: 1,
        uncommittedFiles: 4,
      }),
    ]);
    expect(bases[0]?.names).toContain('main');
    await start();
    expect((await local.listBranches()).branches).toEqual([]);
  });
});

describe('reading a branch', () => {
  it('shows committed and uncommitted changes and leaves the folder alone', async () => {
    const before = [
      git('status', '--porcelain'),
      git('diff', '--cached'),
      git('rev-parse', 'HEAD'),
    ];
    const id = await start();
    const changes = await files.list(id);
    expect(
      changes.files.map((file) => [file.path, file.status, file.additions, file.deletions]),
    ).toEqual([
      ['a.txt', 'modified', 1, 1],
      ['b.txt', 'added', 2, 0],
      ['gone.txt', 'removed', 0, 1],
      ['new file.txt', 'added', 1, 0],
    ]);
    expect(stored(id)).toMatchObject({
      title: 'feature',
      local: { commits: 1, uncommittedFiles: 4, missing: false },
    });
    expect(
      await files.getDiff(id, changes.headSha, changes.mergeBase, 'a.txt', null),
    ).toMatchObject({ original: 'one\ntwo\nthree\n', modified: 'one\nTWO\nthree\n' });
    expect((await files.listCommits(id)).map((commit) => commit.subject)).toEqual(['add b']);
    const uncommitted = await files.listSince(id, changes.branchSha!, changes.headSha);
    expect(uncommitted.files).toHaveLength(4);
    expect([
      git('status', '--porcelain'),
      git('diff', '--cached'),
      git('rev-parse', 'HEAD'),
    ]).toEqual(before);
  });

  it('leaves out another repository inside the folder', async () => {
    const nested = join(folder, 'nested');
    mkdirSync(nested);
    execFileSync('git', ['init', '-q', nested]);
    writeFileSync(join(nested, 'file.txt'), 'x');
    const id = await start();
    expect((await files.list(id)).files).toHaveLength(4);
    expect(stored(id).local?.uncommittedFiles).toBe(4);
  });

  it('moves the head for new edits, and not for committing the same files', async () => {
    const id = await start();
    const first = stored(id).headSha;
    git('add', '--all');
    git('commit', '-qm', 'the rest');
    await local.refresh(id);
    expect(stored(id)).toMatchObject({
      headSha: first,
      local: { commits: 2, uncommittedFiles: 0 },
    });
    write('a.txt', 'changed again\n');
    await local.refresh(id);
    expect(stored(id).headSha).not.toBe(first);
    const since = await files.listSince(id, first, stored(id).headSha);
    expect(since.files.map((file) => file.path)).toEqual(['a.txt']);
  });

  it('keeps the review when the branch is deleted', async () => {
    const id = await start();
    git('add', '--all');
    git('commit', '-qm', 'the rest');
    git('switch', '-q', 'main');
    git('branch', '-qD', 'feature');
    await local.refresh(id);
    expect(stored(id).local?.missing).toBe(true);
    expect((await files.list(id)).files).toHaveLength(4);
  });

  it('deletes the review and its refs, and not the branch', async () => {
    const id = await start();
    expect(git('for-each-ref', 'refs/preview')).not.toBe('');
    expect(await local.remove(id)).toEqual({ status: 'removed' });
    expect(listPullRequests(db)).toEqual([]);
    expect(git('for-each-ref', 'refs/preview')).toBe('');
    expect(read('new file.txt')).toBe('new\n');
  });
});

describe('agents in the folder', () => {
  it('gives the agent the diff and the folder, then undoes only its edits', async () => {
    const id = await start();
    const taskId = await sendToAgent(id);
    const context = await loadTaskContext(db, provider, taskId, local);
    expect(context).toMatchObject({ local: true, headBranch: 'feature' });
    expect(context.files.find((file) => file.path === 'a.txt')?.patch).toContain('+TWO');

    expect(await local.openFolder(id, taskId)).toEqual({
      status: 'ready',
      path: folder,
      ownFolder: true,
    });
    write('a.txt', 'fixed\n');
    write('agent.txt', 'made by the agent\n');
    rmSync(join(folder, 'b.txt'));
    await local.closeFolder(taskId);
    endTask(taskId);
    expect(listAgentTasks(db)[0]?.edits).toEqual({ files: 3, undone: false });
    expect((await files.list(id)).files.map((file) => file.path)).toContain('agent.txt');

    // Written by the user after the agent finished.
    write('mine.txt', 'mine\n');
    const staged = git('diff', '--cached');
    expect(await local.undoEdits(taskId)).toEqual({ status: 'undone' });
    expect(read('a.txt')).toBe('one\nTWO\nthree\n');
    expect(read('b.txt')).toBe('committed\nmore\n');
    expect(existsSync(join(folder, 'agent.txt'))).toBe(false);
    expect(read('mine.txt')).toBe('mine\n');
    expect(git('diff', '--cached')).toBe(staged);
    expect(await local.undoEdits(taskId)).toMatchObject({ status: 'rejected' });
  });

  it('refuses to undo over a later change to the same file', async () => {
    const id = await start();
    const taskId = await sendToAgent(id);
    await local.openFolder(id, taskId);
    write('a.txt', 'fixed\n');
    await local.closeFolder(taskId);
    endTask(taskId);
    write('a.txt', 'fixed, then changed by me\n');
    expect(await local.undoEdits(taskId)).toEqual({
      status: 'rejected',
      message: 'a.txt changed after the agent finished. Undoing would lose that.',
    });
    expect(read('a.txt')).toBe('fixed, then changed by me\n');
  });

  it('keeps the first snapshot across a retry', async () => {
    const id = await start();
    const taskId = await sendToAgent(id);
    await local.openFolder(id, taskId);
    write('a.txt', 'first try\n');
    await local.closeFolder(taskId);
    await local.openFolder(id, taskId);
    write('a.txt', 'second try\n');
    await local.closeFolder(taskId);
    endTask(taskId);
    expect(await local.undoEdits(taskId)).toEqual({ status: 'undone' });
    expect(read('a.txt')).toBe('one\nTWO\nthree\n');
  });

  it('refuses to send a review of files that changed since', async () => {
    const id = await start();
    const { headSha, mergeBase } = await files.list(id);
    write('a.txt', 'changed\n');
    expect(
      await reviews.submit({
        pullRequestId: id,
        headSha,
        mergeBase,
        draftIds: [],
        findingIds: [],
        verdict: 'comment',
        body: 'Fix',
        sendToAgent: true,
      }),
    ).toMatchObject({ status: 'rejected' });
    expect(listAgentTasks(db)).toEqual([]);
  });

  it('does not refresh or remove the review while the agent works', async () => {
    const id = await start();
    const taskId = await sendToAgent(id);
    const { headSha } = stored(id);
    await local.openFolder(id, taskId);
    write('a.txt', 'half done\n');
    await local.refresh(id);
    expect(stored(id).headSha).toBe(headSha);
    expect(await local.remove(id)).toEqual({
      status: 'rejected',
      message: 'Stop the agent first.',
    });
  });
});

describe('creating the pull request', () => {
  const input = (id: number) => ({
    pullRequestId: id,
    headSha: stored(id).headSha,
    title: 'My feature',
    description: 'Why',
    commitMessage: 'the rest',
    draft: false,
  });

  it('commits what was reviewed, pushes it and carries the review on', async () => {
    const id = await start();
    const { headSha, mergeBase } = await files.list(id);
    syncReviewRounds(db, id, headSha);
    createReviewDraft(db, {
      pullRequestId: id,
      headSha,
      mergeBase,
      path: 'a.txt',
      side: 'modified',
      startLine: null,
      line: 2,
      body: 'Keep me',
      category: null,
    });
    createPullRequest.mockImplementation((_repository, pull) => Promise.resolve(opened(pull)));

    expect(await local.createPullRequest(input(id))).toEqual({ status: 'created', number: 7 });
    expect(createPullRequest).toHaveBeenCalledWith(
      'o/app',
      expect.objectContaining({ headBranch: 'feature', baseBranch: 'main', body: 'Why' }),
    );
    expect(git('status', '--porcelain')).toBe('');
    expect(git('log', '-1', '--format=%s')).toBe('the rest');
    const head = git('rev-parse', 'HEAD');
    expect(stored(id)).toMatchObject({ number: 7, title: 'My feature', headSha: head });
    expect(stored(id).local).toBeUndefined();
    expect(listReviewDrafts(db, id)).toEqual([
      expect.objectContaining({ body: 'Keep me', headSha: head }),
    ]);
    expect(syncReviewRounds(db, id, head)).toHaveLength(1);
    // A sync that listed the pull requests just before this one was made.
    replacePullRequests(db, repositoryId, []);
    expect(stored(id).number).toBe(7);
  });

  it('can be tried again after GitHub refuses', async () => {
    const id = await start();
    createPullRequest.mockRejectedValueOnce(new GitHubApiError(422, '/pulls', 'No.'));
    expect(await local.createPullRequest(input(id))).toEqual({
      status: 'rejected',
      message: "The branch is pushed, but GitHub didn't open the pull request. No.",
    });
    createPullRequest.mockImplementation((_repository, pull) => Promise.resolve(opened(pull)));
    expect(await local.createPullRequest(input(id))).toMatchObject({ status: 'created' });
    expect(git('rev-list', '--count', 'main..feature')).toBe('2');
  });

  it('refuses when the files changed since the review', async () => {
    const id = await start();
    const request = input(id);
    write('a.txt', 'changed\n');
    expect(await local.createPullRequest(request)).toMatchObject({ status: 'rejected' });
    expect(createPullRequest).not.toHaveBeenCalled();
    expect(git('rev-list', '--count', 'main..feature')).toBe('1');
  });

  it('moves work on the base branch to a new branch', async () => {
    git('stash', '-qu');
    git('switch', '-q', 'main');
    write('a.txt', 'on main\n');
    const id = await start('main', 'main');
    createPullRequest.mockImplementation((_repository, pull) => Promise.resolve(opened(pull)));
    expect(await local.createPullRequest(input(id))).toMatchObject({ status: 'rejected' });
    expect(await local.createPullRequest({ ...input(id), newBranch: 'from-main' })).toMatchObject({
      status: 'created',
    });
    expect(git('branch', '--show-current')).toBe('from-main');
    expect(git('rev-parse', 'main')).toBe(git('rev-parse', 'origin/main'));
  });

  it('carries on as the pull request someone else opened for the branch', async () => {
    const id = await start();
    git('add', '--all');
    git('commit', '-qm', 'the rest');
    git('push', '-q', 'origin', 'feature');
    await local.refresh(id);
    const pull = opened({
      title: 'By the AI',
      body: '',
      headBranch: 'feature',
      baseBranch: 'main',
      draft: false,
    });
    replacePullRequests(db, repositoryId, [pull]);
    expect(listPullRequests(db)).toEqual([
      expect.objectContaining({ id, number: 7, title: 'By the AI', headSha: pull.headSha }),
    ]);
  });
});

it('sees an edit of the same size made in the same second as a commit', async () => {
  // Only the file's contents tell the two versions apart.
  git('config', 'core.trustctime', 'false');
  const time = 1_700_000_000;
  const path = join(folder, 'b.txt');
  write('b.txt', 'value 1\n');
  utimesSync(path, time, time);
  git('add', '.');
  git('commit', '-qm', 'set value');
  utimesSync(join(folder, '.git', 'index'), time, time);
  write('b.txt', 'value 2\n');
  utimesSync(path, time, time);

  const { sha } = await snapshotFolder(folder);
  expect(git('show', `${sha}:b.txt`)).toBe('value 2');
});
