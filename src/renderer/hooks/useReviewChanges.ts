import { useState } from 'react';
import type { PullRequest } from '../../shared/contracts/pull-requests.ts';
import { SINCE_REVIEW, UNCOMMITTED } from '../app/ChangedFiles.tsx';
import {
  localVersion,
  usePullRequestChangesSince,
  usePullRequestCommitFiles,
  usePullRequestCommits,
  usePullRequestFiles,
  useRepositoryFiles,
} from './usePullRequestFiles.ts';
import { useReviewRounds } from './useReviewRounds.ts';

interface ShownRefs {
  headSha: string;
  baseBranch: string;
  // See localVersion.
  version: string | undefined;
}

const refsOf = (pullRequest: PullRequest): ShownRefs => ({
  headSha: pullRequest.headSha,
  baseBranch: pullRequest.baseBranch,
  version: localVersion(pullRequest),
});

// The files a review looks at: all changes of the pull request, the changes since the last
// review, the uncommitted ones, or one commit. It can also list the whole repository.
export function useReviewChanges(pullRequestId: number, pullRequest: PullRequest | undefined) {
  // The diff stays at the commits it opened with. New commits show when the reviewer asks.
  const [shownRefs, setShownRefs] = useState<ShownRefs>();
  const version = localVersion(pullRequest);
  if (
    pullRequest &&
    (!shownRefs ||
      // A local review whose files are the same, but were committed, or whose branch is now a
      // pull request, moves along by itself.
      (shownRefs.version !== version &&
        (version === undefined || shownRefs.headSha === pullRequest.headSha)))
  ) {
    setShownRefs(refsOf(pullRequest));
  }
  const files = usePullRequestFiles(
    pullRequestId,
    shownRefs?.headSha,
    shownRefs?.baseBranch,
    shownRefs?.version,
  );
  const commits = usePullRequestCommits(pullRequestId, files.data?.headSha, shownRefs?.version);
  const branchSha = files.data?.branchSha;
  const hasUncommitted = branchSha !== undefined && branchSha !== files.data?.headSha;
  const rounds = useReviewRounds(pullRequestId, files.data?.headSha);
  const round = rounds.data?.at(-1);
  const baselineSha = round?.baselineSha ?? undefined;

  // The reviewer's pick: 'all', SINCE_REVIEW or a commit. A re-review opens on the changes since
  // the last one until they pick.
  const [chosenView, setChosenView] = useState<string>();
  const chosen = chosenView ?? (baselineSha ? SINCE_REVIEW : 'all');
  // A saved commit is used once the list shows it is still part of the pull request.
  const unknownCommit =
    chosen !== 'all' &&
    chosen !== SINCE_REVIEW &&
    chosen !== UNCOMMITTED &&
    !commits.data?.some((commit) => commit.sha === chosen);
  const view =
    (chosen === SINCE_REVIEW && !baselineSha) ||
    (chosen === UNCOMMITTED && !hasUncommitted) ||
    unknownCommit
      ? 'all'
      : chosen;
  // Both of these show what changed since a commit.
  const sinceSha =
    view === SINCE_REVIEW ? baselineSha : view === UNCOMMITTED ? branchSha : undefined;
  const commitSha = view === 'all' || sinceSha ? undefined : view;

  // Browsing lists the repository's files, including the ones the pull request leaves alone.
  const [browsing, setBrowsing] = useState(false);
  const repositoryFiles = useRepositoryFiles(pullRequestId, files.data?.headSha, browsing);
  // The changes since the last review, one commit on its own and browsing are read-only: no
  // file decisions, comments or threads.
  const readOnlyView = view !== 'all' || browsing;

  const commitFiles = usePullRequestCommitFiles(pullRequestId, commitSha);
  const sinceFiles = usePullRequestChangesSince(
    pullRequestId,
    sinceSha,
    sinceSha && files.data?.headSha,
  );
  const shown = sinceSha ? sinceFiles : commitSha ? commitFiles : files;

  // The list can be read after a push the last sync hadn't seen, so it counts as shown too.
  const newCommits =
    pullRequest !== undefined &&
    shownRefs !== undefined &&
    files.data !== undefined &&
    (pullRequest.baseBranch !== shownRefs.baseBranch ||
      (pullRequest.headSha !== shownRefs.headSha && pullRequest.headSha !== files.data.headSha));
  function showNewCommits() {
    if (pullRequest) {
      setShownRefs(refsOf(pullRequest));
    }
  }
  // With nothing on show there is no place to lose, so new changes show by themselves.
  if (pullRequest?.local && newCommits && files.data?.files.length === 0) showNewCommits();
  // How many files of a local review changed on disk since the version on show.
  const changedOnDisk = usePullRequestChangesSince(
    pullRequestId,
    pullRequest?.local && newCommits ? files.data?.headSha : undefined,
    pullRequest?.headSha,
  ).data?.files.length;

  return {
    files,
    commits,
    rounds,
    round,
    baselineSha,
    chosenView,
    setChosenView,
    view,
    browsing,
    setBrowsing,
    repositoryFiles,
    readOnlyView,
    shown,
    hasUncommitted,
    changedOnDisk,
    newCommits,
    showNewCommits,
  };
}
