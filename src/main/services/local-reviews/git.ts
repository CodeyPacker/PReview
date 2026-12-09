import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdtemp, rm, stat, utimes } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHunks } from '../../providers/github/patch.ts';
import type { ProviderChangedFile, ProviderFilePatch } from '../../providers/types.ts';

const TIMEOUT_MS = 120_000;
// A diff of a large branch is far past Node's 1 MB default.
const MAX_OUTPUT = 512 * 1024 * 1024;

// Git that runs none of the repository's hooks or file monitors, and never takes the index
// lock just to read, so it can't get in the way of the user's own Git commands.
const FLAGS = ['-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false'];

export function gitBytes(
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
  // Text for Git to read, such as a list of paths too long for its arguments.
  input = '',
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...FLAGS, ...args],
      {
        cwd,
        encoding: 'buffer',
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_LITERAL_PATHSPECS: '1',
          ...env,
        },
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        reject(new GitError(stderr.toString('utf8').trim() || error.message));
      },
    );
    // Git can end before it reads everything. Its exit says why.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

// Git's own message, which is safe to show.
export class GitError extends Error {}

export async function git(
  cwd: string,
  args: string[],
  env?: Record<string, string>,
  input?: string,
): Promise<string> {
  return (await gitBytes(cwd, args, env, input)).toString('utf8').trimEnd();
}

const fields = (output: string) => output.split('\0').filter(Boolean);

// The commit a ref is at, or undefined when there is none.
export function commitOf(cwd: string, ref: string): Promise<string | undefined> {
  return git(cwd, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]).then(
    (sha) => sha || undefined,
    () => undefined,
  );
}

export const treeOf = (cwd: string, sha: string) =>
  git(cwd, ['rev-parse', '--verify', `${sha}^{tree}`]);

// Where each branch is checked out: the repository's folder and its linked worktrees.
export async function checkouts(cwd: string): Promise<Map<string, string>> {
  const folders = new Map<string, string>();
  let folder = '';
  for (const line of (await git(cwd, ['worktree', 'list', '--porcelain'])).split('\n')) {
    if (line.startsWith('worktree ')) folder = line.slice('worktree '.length);
    if (line.startsWith('branch refs/heads/') && existsSync(folder)) {
      folders.set(line.slice('branch refs/heads/'.length), folder);
    }
  }
  return folders;
}

// The files in a folder that aren't committed, new ones included and ignored ones not.
export async function uncommittedPaths(folder: string): Promise<string[]> {
  const output = await git(folder, [
    'status',
    '--porcelain',
    '-z',
    '--no-renames',
    '--untracked-files=all',
  ]);
  // One that ends in a slash is another repository inside the folder, whose files aren't ours.
  return fields(output)
    .map((entry) => entry.slice(3))
    .filter((path) => !path.endsWith('/'));
}

// When the newest of these files was last changed. 0 when none exists, such as deleted ones.
export async function lastChanged(folder: string, paths: readonly string[]): Promise<number> {
  const times = await Promise.all(
    paths.map((path) =>
      lstat(join(folder, path)).then(
        (stats) => stats.mtimeMs,
        () => 0,
      ),
    ),
  );
  return times.reduce((newest, time) => Math.max(newest, time), 0);
}

// Copies an index with its time, rounded down to a second. Git rereads files that are as new as
// the index, so a copy with a newer time would hide an edit made right after a commit.
export async function copyIndex(from: string, to: string): Promise<void> {
  const time = Math.floor((await stat(from)).mtimeMs / 1000);
  await copyFile(from, to);
  await utimes(to, time, time);
}

// Runs fn with a private copy of the folder's index, so the user's staged files stay as they are.
async function withIndexCopy<T>(
  folder: string,
  fn: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const temp = await mkdtemp(join(tmpdir(), 'preview-index-'));
  try {
    const index = join(temp, 'index');
    const gitDir = await git(folder, ['rev-parse', '--absolute-git-dir']);
    // A repository where nothing was ever staged has no index.
    const source = join(gitDir, 'index');
    if (existsSync(source)) await copyIndex(source, index);
    return await fn({ GIT_INDEX_FILE: index });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

// The same files on the same commit always give the same snapshot commit.
const SNAPSHOT_IDENTITY = Object.fromEntries(
  ['AUTHOR', 'COMMITTER'].flatMap((role) => [
    [`GIT_${role}_NAME`, 'PReview'],
    [`GIT_${role}_EMAIL`, 'preview@localhost'],
    [`GIT_${role}_DATE`, '2000-01-01T00:00:00Z'],
  ]),
);

// A commit with everything in the folder that Git doesn't ignore, on top of its last commit.
// It is on no branch, and the folder and its index stay as they are. Without uncommitted files
// it is the last commit itself.
export async function snapshotFolder(folder: string): Promise<{ sha: string; branchSha: string }> {
  const branchSha = await git(folder, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const tree = await withIndexCopy(folder, async (env) => {
    await git(folder, ['add', '--update'], env);
    const others = await git(folder, ['ls-files', '--others', '--exclude-standard', '-z'], env);
    // One that ends in a slash is another repository inside the folder, whose files aren't ours.
    const added = fields(others).filter((path) => !path.endsWith('/'));
    if (added.length > 0) {
      const args = ['update-index', '--add', '--replace', '-z', '--stdin'];
      await git(folder, args, env, added.map((path) => `${path}\0`).join(''));
    }
    return git(folder, ['write-tree'], env);
  });
  if (tree === (await treeOf(folder, branchSha))) return { sha: branchSha, branchSha };
  const sha = await git(
    folder,
    ['commit-tree', tree, '-p', branchSha, '-m', 'PReview snapshot'],
    SNAPSHOT_IDENTITY,
  );
  return { sha, branchSha };
}

// Puts files back as they are in a commit. Files the commit doesn't have are deleted. The
// user's index stays as it is.
export async function restoreFiles(
  folder: string,
  sha: string,
  paths: readonly string[],
): Promise<void> {
  const kept = new Set(fields(await git(folder, ['ls-tree', '-r', '-z', '--name-only', sha])));
  await withIndexCopy(folder, async (env) => {
    await git(folder, ['read-tree', '--reset', sha], env);
    // Deletions go first, so a file can come back where a folder was.
    for (const path of paths) {
      if (!kept.has(path)) await removeInside(folder, path);
    }
    const restored = paths.filter((path) => kept.has(path));
    for (let start = 0; start < restored.length; start += 200) {
      await git(
        folder,
        ['checkout-index', '--force', '--', ...restored.slice(start, start + 200)],
        env,
      );
    }
  });
}

// Deletes a file of the folder. A path through a symlinked folder could be anywhere, so it is
// left alone.
async function removeInside(folder: string, path: string): Promise<void> {
  const parts = path.split('/');
  for (let depth = 1; depth < parts.length; depth++) {
    const parent = await lstat(join(folder, ...parts.slice(0, depth))).catch(() => undefined);
    if (!parent?.isDirectory()) return;
  }
  await rm(join(folder, path), { force: true });
}

const STATUSES: Record<string, ProviderChangedFile['status']> = {
  A: 'added',
  D: 'removed',
  M: 'modified',
  R: 'renamed',
  C: 'copied',
  T: 'changed',
};

// The files that differ between two commits, with each one's diff.
export async function diffCommits(
  cwd: string,
  from: string,
  to: string,
): Promise<(ProviderChangedFile & ProviderFilePatch)[]> {
  const range = [from, to, '--'];
  const [raw, patches] = await Promise.all([
    git(cwd, ['diff-tree', '-r', '-M', '--raw', '-z', '--full-index', ...range]),
    git(cwd, [
      'diff-tree',
      '-r',
      '-M',
      '-p',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      ...range,
    ]),
  ]);
  // Every line of a file's diff starts with a space, + or -, so this only matches headers.
  const sections = patches.split(/^(?=diff --git )/m).filter(Boolean);
  const entries = raw.split('\0');
  const files: (ProviderChangedFile & ProviderFilePatch)[] = [];
  let section = 0;
  for (let index = 0; entries[index]?.startsWith(':');) {
    const [, , oldSha = '', newSha = '', letters = 'M'] = entries[index]!.split(' ');
    const letter = letters[0]!;
    const moved = letter === 'R' || letter === 'C';
    const previousPath = moved ? entries[index + 1]! : null;
    const path = entries[index + (moved ? 2 : 1)]!;
    index += moved ? 3 : 2;
    // A file that turned into a symlink, or back, is shown as a removal and an addition.
    const patch = letter === 'T' ? null : textPatch(sections[section]);
    section += letter === 'T' ? 2 : 1;
    files.push({
      path,
      previousPath,
      status: STATUSES[letter] ?? 'changed',
      // GitHub gives a removed file the id it had.
      blobSha: letter === 'D' ? oldSha : newSha,
      ...countLines(patch),
      hunks: patch === null ? null : parseHunks(patch),
      patch,
    });
  }
  return files;
}

// A file's diff from its first hunk on. Null for a binary file, and empty when only its name
// or mode changed.
function textPatch(section: string | undefined): string | null {
  if (section === undefined || /^Binary files /m.test(section)) return null;
  const start = section.search(/^@@/m);
  return start === -1 ? '' : section.slice(start).trimEnd();
}

function countLines(patch: string | null): { additions: number; deletions: number } {
  const lines = patch?.split('\n') ?? [];
  return {
    additions: lines.filter((line) => line.startsWith('+')).length,
    deletions: lines.filter((line) => line.startsWith('-')).length,
  };
}

// How many files differ between two commits.
export async function countChanged(cwd: string, from: string, to: string): Promise<number> {
  if (from === to) return 0;
  return (await changedPaths(cwd, from, to)).length;
}

// The paths that differ between two commits. A rename counts as both.
export async function changedPaths(cwd: string, from: string, to: string): Promise<string[]> {
  return fields(
    await git(cwd, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', from, to, '--']),
  );
}

// A file's bytes at a commit, or undefined when it isn't there.
export async function readFileAt(
  cwd: string,
  sha: string,
  path: string,
): Promise<Buffer | undefined> {
  const entry = await git(cwd, ['ls-tree', '-z', '--full-tree', sha, '--', path]);
  const blob = /^\d+ blob ([0-9a-f]+)\t/.exec(entry)?.[1];
  return blob ? gitBytes(cwd, ['cat-file', 'blob', blob]) : undefined;
}
