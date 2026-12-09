import type { DatabaseSync } from 'node:sqlite';
import type { LocalBranch, LocalBranches } from '../../../shared/contracts/local-reviews.ts';
import type { log as appLog } from '../../logging/log.ts';
import { listRepositories } from '../repositories/registry.ts';
import { checkouts, commitOf, git, lastChanged, uncommittedPaths } from './git.ts';

// Older branches are unlikely to be waiting for a review.
const MAX_BRANCHES = 50;
const REPOSITORIES_AT_ONCE = 6;

// The commit a branch is compared with. The remote's copy of the base comes first, because
// that is what a pull request would be compared with. Undefined when neither exists.
export async function baseCommit(path: string, baseBranch: string): Promise<string | undefined> {
  return (
    (await commitOf(path, `refs/remotes/origin/${baseBranch}`)) ??
    (await commitOf(path, `refs/heads/${baseBranch}`))
  );
}

// The branch others are compared with: the remote's default one, or else main or master.
async function defaultBase(path: string): Promise<string | undefined> {
  const remote = await git(path, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).catch(
    () => '',
  );
  if (remote) return remote.slice('refs/remotes/origin/'.length);
  for (const name of ['main', 'master']) {
    if (await baseCommit(path, name)) return name;
  }
  return (
    (await git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')) || undefined
  );
}

async function baseNames(path: string): Promise<string[]> {
  const refs = await git(path, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes/origin',
  ]);
  const names = refs
    .split('\n')
    .filter(Boolean)
    .map((ref) => ref.replace(/^refs\/(heads|remotes\/origin)\//, ''))
    .filter((name) => name !== 'HEAD');
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

async function changedBranches(
  repositoryId: number,
  path: string,
  baseBranch: string,
  skipped: ReadonlySet<string>,
): Promise<LocalBranch[]> {
  const base = await baseCommit(path, baseBranch);
  if (!base) return [];
  const folders = await checkouts(path);
  const refs = await git(path, [
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(refname)%00%(committerdate:unix)',
    'refs/heads',
  ]);
  const branches: LocalBranch[] = [];
  for (const [index, line] of refs.split('\n').filter(Boolean).entries()) {
    const [ref = '', committed = '0'] = line.split('\0');
    const branch = ref.slice('refs/heads/'.length);
    const folder = folders.get(branch);
    if (skipped.has(branch) || (index >= MAX_BRANCHES && !folder)) continue;
    const commits = Number(await git(path, ['rev-list', '--count', `${base}..${ref}`]));
    const paths = folder ? await uncommittedPaths(folder) : [];
    if (commits === 0 && paths.length === 0) continue;
    const changed = folder ? await lastChanged(folder, paths) : 0;
    branches.push({
      repositoryId,
      branch,
      baseBranch,
      commits,
      uncommittedFiles: paths.length,
      changedAt: new Date(Math.max(Number(committed) * 1000, changed)).toISOString(),
    });
  }
  return branches;
}

// Every branch on this computer with changes that aren't in a pull request or already in the
// Inbox. A repository Git can't read is left out.
export async function listLocalBranches(
  db: DatabaseSync,
  log: Pick<typeof appLog, 'warn'>,
): Promise<LocalBranches> {
  const taken = new Map<number, Set<string>>();
  for (const row of db.prepare('SELECT repository_id, head_branch FROM pull_requests').all() as {
    repository_id: number;
    head_branch: string;
  }[]) {
    taken.set(row.repository_id, (taken.get(row.repository_id) ?? new Set()).add(row.head_branch));
  }
  const waiting = listRepositories(db).filter((repository) => repository.status === 'available');
  const result: LocalBranches = { branches: [], bases: [] };
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        const base = await defaultBase(next.path);
        if (!base) continue;
        const branches = await changedBranches(
          next.id,
          next.path,
          base,
          taken.get(next.id) ?? new Set(),
        );
        if (branches.length === 0) continue;
        result.branches.push(...branches);
        result.bases.push({ repositoryId: next.id, names: await baseNames(next.path) });
      } catch (error) {
        log.warn('Could not list the branches of a repository', next.path, error);
      }
    }
  };
  await Promise.all(Array.from({ length: REPOSITORIES_AT_ONCE }, worker));
  result.branches.sort((a, b) => b.changedAt.localeCompare(a.changedAt));
  return result;
}
