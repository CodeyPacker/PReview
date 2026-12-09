import type { PullRequestCommit } from '../../../shared/contracts/pull-request-files.ts';
import type { ProviderChangedFile, ProviderFilePatch } from '../../providers/types.ts';
import { commitOf, diffCommits, git, readFileAt } from './git.ts';

// Git's empty folder, which a first commit is compared with.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export interface LocalVersion {
  headSha: string;
  mergeBase: string;
  branchSha: string;
}

// Reads a local review's code from the repository on this computer. It takes commits like the
// GitHub provider does, snapshots included.
export class LocalReader {
  constructor(
    // The repository's folder.
    private readonly path: string,
    // The version the review is at now. Null once the branch is a pull request, which GitHub
    // answers for.
    readonly current: LocalVersion | null,
  ) {}

  // Whether the review is still of a branch that isn't a pull request.
  hasCurrent(): this is LocalReader & { current: LocalVersion } {
    return this.current !== null;
  }

  changesBetween(from: string, to: string): Promise<(ProviderChangedFile & ProviderFilePatch)[]> {
    return diffCommits(this.path, from, to);
  }

  // The commits after from, up to to. Oldest first.
  async commits(from: string, to: string): Promise<PullRequestCommit[]> {
    const output = await git(this.path, [
      'log',
      '--reverse',
      '--format=%H%x00%s',
      `${from}..${to}`,
    ]);
    return output
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha = '', subject = ''] = line.split('\0');
        return { sha, subject, authorLogin: null };
      });
  }

  async parentOf(sha: string): Promise<string> {
    return (await commitOf(this.path, `${sha}^`)) ?? EMPTY_TREE;
  }

  bytes(path: string, sha: string): Promise<Uint8Array | undefined> {
    return readFileAt(this.path, sha, path);
  }

  async text(path: string, sha: string): Promise<string | undefined> {
    return (await readFileAt(this.path, sha, path))?.toString('utf8');
  }

  async paths(sha: string): Promise<string[]> {
    const output = await git(this.path, ['ls-tree', '-r', '-z', '--name-only', sha]);
    return output.split('\0').filter(Boolean);
  }
}
