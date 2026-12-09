import type { DatabaseSync } from 'node:sqlite';
import type {
  PullRequestChanges,
  RepositoryFiles,
  PullRequestCommit,
  PullRequestFileDiff,
} from '../../../shared/contracts/pull-request-files.ts';
import type { GitProvider } from '../../providers/types.ts';
import type { LocalReviews } from '../local-reviews/local-reviews.ts';

// Files above this many characters are not sent to the renderer.
export const MAX_FILE_LENGTH = 1_000_000;
// Images above this many bytes are not sent either.
export const MAX_IMAGE_BYTES = 5_000_000;

const imageTypes: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

function imageType(path: string): string | undefined {
  return imageTypes[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
}

function toDataUrl(type: string, bytes: Uint8Array | undefined): string | null {
  return bytes ? `data:${type};base64,${Buffer.from(bytes).toString('base64')}` : null;
}

interface ContentSource {
  // Each is undefined when the file doesn't exist at the commit.
  text(path: string, sha: string): Promise<string | undefined>;
  bytes(path: string, sha: string): Promise<Uint8Array | undefined>;
}

// How often to read the files again when the pull request changes while they are read.
const MAX_ATTEMPTS = 3;

export interface PullRequestFilesDeps {
  db: DatabaseSync;
  provider: GitProvider;
  // Reads the branches on this computer that aren't pull requests yet.
  local?: Pick<LocalReviews, 'reader'>;
}

// Reads what a pull request changes from the provider, when a review asks for it. Nothing is
// cached here. The renderer holds the commits that list returned and sends them back for
// every file, so one review reads one snapshot.
export class PullRequestFiles {
  constructor(private readonly deps: PullRequestFilesDeps) {}

  // The files of the pull request as it is now, with the commits they are at.
  async list(pullRequestId: number): Promise<PullRequestChanges> {
    const local = await this.localReader(pullRequestId);
    if (local) {
      const { headSha, mergeBase, branchSha } = local.current;
      const files = await local.changesBetween(mergeBase, headSha);
      return { headSha, mergeBase, branchSha, files };
    }
    const { provider } = this.deps;
    const repository = this.findRepository(pullRequestId);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const before = await provider.getPullRequestRefs(repository.fullName, repository.number);
      const [files, mergeBase] = await Promise.all([
        provider.getPullRequestFiles(repository.fullName, repository.number),
        provider.getMergeBase(repository.fullName, before.baseBranch, before.headSha),
      ]);
      // A push or a new base branch during the reads would mix two snapshots. Read again.
      const after = await provider.getPullRequestRefs(repository.fullName, repository.number);
      if (after.headSha === before.headSha && after.baseBranch === before.baseBranch) {
        return { headSha: before.headSha, mergeBase, files };
      }
    }
    throw new Error('The pull request kept changing while its files were read. Try again.');
  }

  // The pull request's description. Empty when it has none.
  async getDescription(pullRequestId: number): Promise<string> {
    if (await this.localReader(pullRequestId)) return '';
    const { fullName, number } = this.findRepository(pullRequestId);
    return this.deps.provider.getPullRequestDescription(fullName, number);
  }

  // The pull request's commits, oldest first.
  async listCommits(pullRequestId: number): Promise<PullRequestCommit[]> {
    const local = await this.localReader(pullRequestId);
    if (local) return local.commits(local.current.mergeBase, local.current.branchSha);
    const { fullName, number } = this.findRepository(pullRequestId);
    return this.deps.provider.getPullRequestCommits(fullName, number);
  }

  // The files one commit changes, shaped like list so the diffs are read the same way.
  async listCommit(pullRequestId: number, sha: string): Promise<PullRequestChanges> {
    const local = await this.localReader(pullRequestId);
    if (local) {
      const parentSha = await local.parentOf(sha);
      const files = await local.changesBetween(parentSha, sha);
      return { headSha: sha, mergeBase: parentSha, files };
    }
    const { fullName } = this.findRepository(pullRequestId);
    const { parentSha, files } = await this.deps.provider.getCommitChanges(fullName, sha);
    return { headSha: sha, mergeBase: parentSha, files };
  }

  // The files that changed between a reviewed commit and the head, shaped like list. The
  // diff of each is taken against baselineSha.
  async listSince(
    pullRequestId: number,
    baselineSha: string,
    headSha: string,
  ): Promise<PullRequestChanges> {
    const local = await this.deps.local?.reader(pullRequestId, [baselineSha, headSha]);
    if (local) {
      const files = await local.changesBetween(baselineSha, headSha);
      return { headSha, mergeBase: baselineSha, files };
    }
    const { fullName } = this.findRepository(pullRequestId);
    const files = await this.deps.provider.getChangesBetween(fullName, baselineSha, headSha);
    return { headSha, mergeBase: baselineSha, files };
  }

  // Every file of the repository at the head, so files the pull request leaves alone can be read.
  async listRepositoryFiles(pullRequestId: number, headSha: string): Promise<RepositoryFiles> {
    const local = await this.deps.local?.reader(pullRequestId, [headSha]);
    if (local) return { headSha, paths: await local.paths(headSha), truncated: false };
    const { fullName } = this.findRepository(pullRequestId);
    const { paths, truncated } = await this.deps.provider.getRepositoryFiles(fullName, headSha);
    return { headSha, paths, truncated };
  }

  // The file before and after the pull request, at the commits list returned.
  async getDiff(
    pullRequestId: number,
    headSha: string,
    mergeBase: string,
    path: string,
    previousPath: string | null,
  ): Promise<PullRequestFileDiff> {
    const source = await this.contentSource(pullRequestId, [mergeBase, headSha]);
    const type = imageType(path);
    if (type) return this.getImageDiff(source, type, headSha, mergeBase, path, previousPath);
    const [original, modified] = await Promise.all([
      source.text(previousPath ?? path, mergeBase),
      source.text(path, headSha),
    ]);
    const texts = [original ?? '', modified ?? ''];
    if (texts.some((text) => text.includes('\0'))) {
      return { original: '', modified: '', unavailable: 'binary', images: null };
    }
    if (texts.some((text) => text.length > MAX_FILE_LENGTH)) {
      return { original: '', modified: '', unavailable: 'too-large', images: null };
    }
    return { original: texts[0] ?? '', modified: texts[1] ?? '', unavailable: null, images: null };
  }

  private async getImageDiff(
    source: ContentSource,
    type: string,
    headSha: string,
    mergeBase: string,
    path: string,
    previousPath: string | null,
  ): Promise<PullRequestFileDiff> {
    const [original, modified] = await Promise.all([
      source.bytes(previousPath ?? path, mergeBase),
      source.bytes(path, headSha),
    ]);
    if ([original, modified].some((bytes) => (bytes?.length ?? 0) > MAX_IMAGE_BYTES)) {
      return { original: '', modified: '', unavailable: 'too-large', images: null };
    }
    return {
      original: '',
      modified: '',
      unavailable: null,
      images: { original: toDataUrl(type, original), modified: toDataUrl(type, modified) },
    };
  }

  // Where a file's contents come from: this computer when it has the commits, or the provider.
  private async contentSource(pullRequestId: number, shas: string[]): Promise<ContentSource> {
    const local = await this.deps.local?.reader(pullRequestId, shas);
    if (local) return local;
    const { provider } = this.deps;
    const { fullName } = this.findRepository(pullRequestId);
    return {
      text: (path, sha) => provider.getFileContent(fullName, path, sha),
      bytes: (path, sha) => provider.getFileBytes(fullName, path, sha),
    };
  }

  private async localReader(pullRequestId: number) {
    const reader = await this.deps.local?.reader(pullRequestId);
    return reader?.hasCurrent() ? reader : undefined;
  }

  private findRepository(pullRequestId: number): { fullName: string; number: number } {
    const row = this.deps.db
      .prepare(
        `SELECT p.number, r.github_owner, r.github_name
         FROM pull_requests p
         JOIN repositories r ON r.id = p.repository_id
         WHERE p.id = ?`,
      )
      .get(pullRequestId) as
      { number: number; github_owner: string | null; github_name: string | null } | undefined;
    if (!row?.github_owner || !row.github_name) throw new Error('Pull request not found.');
    return { fullName: `${row.github_owner}/${row.github_name}`, number: row.number };
  }
}
