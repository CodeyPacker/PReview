import { askReviewQuestion } from '../services/pull-requests/review-question.ts';
import { SavedTours } from '../services/pull-requests/saved-tours.ts';
import { TourStore } from '../services/pull-requests/tour-store.ts';
import { runCodexTourPrompt } from '../agents/codex/tour.ts';
import { Tours } from '../services/pull-requests/tours.ts';
import { runTourPrompt } from '../agents/claude/tour.ts';
import type { ClearPackageCacheResult } from '../../shared/contracts/settings.ts';
import { app } from 'electron';
import type { ExportBackupResult, RestoreBackupResult } from '../../shared/contracts/backups.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { AppInfo } from '../../shared/contracts/ipc.ts';
import type { GitHubAccounts } from '../services/github/accounts.ts';
import { clearReviewData } from '../services/pull-requests/clear-review-data.ts';
import type { Notifier } from '../services/notifications.ts';
import type { Updates } from '../services/updates.ts';
import type { RepositoryDiscovery } from '../services/repositories/discovery.ts';
import {
  createReviewDraft,
  deleteReviewDraft,
  listReviewDrafts,
  updateReviewDraft,
} from '../services/pull-requests/drafts.ts';
import {
  createReviewFinding,
  deleteReviewFinding,
  getFindingScreenshot,
  listReviewFindings,
  setReviewFindingResolution,
  updateReviewFinding,
} from '../services/pull-requests/findings.ts';
import { listFileReviewMarks, setFileReviewMark } from '../services/pull-requests/marks.ts';
import { getMergedPullRequest } from '../services/pull-requests/merged.ts';
import { finishReview, getReviewCompletion } from '../services/pull-requests/completions.ts';
import {
  getActiveReview,
  getReviewSession,
  saveReviewSession,
  setActiveReview,
} from '../services/pull-requests/sessions.ts';
import { endReviewRound, syncReviewRounds } from '../services/pull-requests/rounds.ts';
import {
  addReviewTime,
  awardReviewQuestion,
  getProgression,
  listXpTransactions,
  setActiveCharacter,
  setOutfit,
  setWeapon,
  startReviewProgress,
} from '../services/progression/xp.ts';
import { listAchievements } from '../services/progression/achievements.ts';
import { getProgressStats } from '../services/progression/stats.ts';
import type { LocalReviews } from '../services/local-reviews/local-reviews.ts';
import type { PullRequestFiles } from '../services/pull-requests/files.ts';
import type { PullRequestReviews } from '../services/pull-requests/reviews.ts';
import type { PullRequestSync } from '../services/pull-requests/sync.ts';
import {
  clearRepositoryAccount,
  setRepositoryAccount,
} from '../services/github/repository-accounts.ts';
import { listRepositories, updateRepositorySettings } from '../services/repositories/registry.ts';
import {
  addWatchedFolder,
  listWatchedFolders,
  removeWatchedFolder,
  setWatchedFolderScanDepth,
} from '../services/repositories/watched-folders.ts';
import { getSettings, updateSettings } from '../services/settings.ts';
import type { RepositorySearch } from '../services/pull-requests/repository-search.ts';
import { listActivity, listAgentTasks, moveQueuedTask } from '../services/agents/activity.ts';
import type { AgentPublisher } from '../services/agents/publisher.ts';
import type { AgentRunner } from '../services/agents/runner.ts';
import { handle } from './handle.ts';

export interface IpcServices {
  clearPackageCache: () => Promise<ClearPackageCacheResult>;
  setLaunchAtLogin: (open: boolean) => void;
  // Opens the folder of log files. Rejects when it can't.
  openLogs: () => Promise<void>;
  // Exports a backup, or restores one, through the system file dialogs.
  backupFiles: {
    export(): Promise<ExportBackupResult>;
    restore(): Promise<RestoreBackupResult>;
  };
  notifier: Notifier;
  updates: Pick<Updates, 'get' | 'check' | 'install'>;
  github: GitHubAccounts;
  discovery: RepositoryDiscovery;
  pullRequests: PullRequestSync;
  localReviews: Pick<
    LocalReviews,
    'listBranches' | 'add' | 'remove' | 'undoEdits' | 'createPullRequest'
  >;
  pullRequestFiles: PullRequestFiles;
  pullRequestReviews: PullRequestReviews;
  repositorySearch: RepositorySearch;
  agentRunner: Pick<
    AgentRunner,
    'wake' | 'stop' | 'forceStop' | 'resume' | 'answer' | 'investigate'
  >;
  agentPublisher: Pick<AgentPublisher, 'push' | 'changes'>;
  // Asks the user for a folder. Resolves undefined when they cancel.
  pickFolder: () => Promise<string | undefined>;
}

export function registerIpcHandlers(
  db: DatabaseSync,
  {
    clearPackageCache,
    setLaunchAtLogin,
    openLogs,
    backupFiles,
    notifier,
    updates,
    github,
    discovery,
    pullRequests,
    localReviews,
    pullRequestFiles,
    pullRequestReviews,
    repositorySearch,
    agentRunner,
    agentPublisher,
    pickFolder,
  }: IpcServices,
): void {
  const engine = new Tours(pullRequestFiles, (prompt, schema, provider) =>
    provider === 'codex'
      ? runCodexTourPrompt(prompt, schema, getSettings(db).wslDistro)
      : runTourPrompt(prompt, schema, getSettings(db), app.getPath('userData')),
  );
  const tours = new SavedTours(new TourStore(db), engine);
  handle('tours.list', (input) => tours.store.list(input));
  handle('tours.resume', (input) => tours.resume(input));
  handle('tours.progress', (input) => tours.store.progress(input));
  handle('tours.start', (input) => tours.start(input));
  handle('tours.ask', (input) => tours.ask(input));
  handle('reviewQuestions.ask', (input) =>
    askReviewQuestion(
      pullRequestFiles,
      (prompt, schema) => runTourPrompt(prompt, schema, getSettings(db), app.getPath('userData')),
      input,
      (answered) => awardReviewQuestion(db, answered),
    ),
  );

  handle('app.getInfo', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform as AppInfo['platform'],
    electronVersion: process.versions.electron,
  }));

  handle('packageCache.clear', clearPackageCache);
  handle('settings.getAll', () => getSettings(db));
  handle('settings.update', (patch) => {
    const settings = updateSettings(db, patch);
    // A higher limit has room for tasks that are waiting.
    if (patch.agentLimit !== undefined) agentRunner.wake();
    if (patch.launchAtLogin !== undefined) setLaunchAtLogin(patch.launchAtLogin);
    if (patch.autoCheckUpdates) void updates.check();
    return settings;
  });
  handle('logs.open', async () => {
    await openLogs();
    return null;
  });
  handle('reviewData.clear', () =>
    tours.busy ? { status: 'busy' as const } : clearReviewData(db),
  );
  handle('backups.export', () => backupFiles.export());
  handle('backups.restore', () => backupFiles.restore());
  handle('notifications.list', () => notifier.list());
  handle('notifications.markAllRead', () => notifier.markAllRead());
  handle('notifications.setQuiet', ({ quiet }) => {
    notifier.setQuiet(quiet);
    return null;
  });
  handle('updates.get', () => updates.get());
  handle('updates.check', () => updates.check());
  handle('updates.install', () => updates.install());

  handle('github.getAuth', () => github.getState());
  handle('github.connect', () => github.connect());
  handle('github.connectWithCli', () => github.connectWithCli());
  handle('github.cancel', () => github.cancel());
  handle('github.disconnect', ({ login }) => github.disconnect(login));

  handle('folders.list', () => listWatchedFolders(db));
  handle('folders.add', async () => {
    const path = await pickFolder();
    if (path) {
      addWatchedFolder(db, path);
      void discovery.scan();
    }
    return listWatchedFolders(db);
  });
  handle('folders.setScanDepth', ({ id, scanDepth }) => {
    setWatchedFolderScanDepth(db, id, scanDepth);
    void discovery.scan();
    return listWatchedFolders(db);
  });
  handle('folders.remove', ({ id }) => {
    removeWatchedFolder(db, id);
    void discovery.scan();
    return listWatchedFolders(db);
  });

  handle('repositories.list', () => discovery.getState());
  handle('repositories.scan', () => {
    void discovery.scan();
    return discovery.getState();
  });
  handle('repositories.updateSettings', ({ id, patch }) => {
    updateRepositorySettings(db, id, patch);
    return discovery.getState();
  });
  // Saves the account for the repository's owner/name, then syncs, since another account may
  // see other pull requests. Stored pull requests are kept, so their drafts are too.
  handle('repositories.setAccount', ({ id, login }) => {
    const repository = listRepositories(db).find((candidate) => candidate.id === id);
    if (!repository?.github) throw new Error('This repository has no GitHub remote.');
    const fullName = `${repository.github.owner}/${repository.github.name}`;
    if (login === null) {
      clearRepositoryAccount(db, fullName);
    } else {
      const account = github.get(login);
      if (!account) throw new Error('That GitHub account is not connected.');
      setRepositoryAccount(db, fullName, account.login, true);
    }
    void pullRequests.refresh();
    return discovery.getState();
  });

  handle('pullRequests.list', () => pullRequests.getState());
  handle('pullRequests.refresh', () => {
    void pullRequests.refresh();
    return pullRequests.getState();
  });

  handle('localReviews.listBranches', () => localReviews.listBranches());
  handle('localReviews.start', (input) => localReviews.add(input));
  handle('localReviews.remove', ({ pullRequestId }) => localReviews.remove(pullRequestId));
  handle('localReviews.endRound', ({ pullRequestId, headSha }) => {
    endReviewRound(db, pullRequestId, headSha);
    return null;
  });
  handle('localReviews.undoEdits', ({ taskId }) => localReviews.undoEdits(taskId));
  handle('localReviews.createPullRequest', (input) => localReviews.createPullRequest(input));

  handle('pullRequestFiles.list', ({ pullRequestId }) => pullRequestFiles.list(pullRequestId));
  handle('pullRequestFiles.getDescription', ({ pullRequestId }) =>
    pullRequestFiles.getDescription(pullRequestId),
  );
  handle('pullRequestFiles.listCommits', ({ pullRequestId }) =>
    pullRequestFiles.listCommits(pullRequestId),
  );
  handle('pullRequestFiles.listCommit', ({ pullRequestId, sha }) =>
    pullRequestFiles.listCommit(pullRequestId, sha),
  );
  handle('pullRequestFiles.listSince', ({ pullRequestId, baselineSha, headSha }) =>
    pullRequestFiles.listSince(pullRequestId, baselineSha, headSha),
  );
  handle('pullRequestFiles.listRepositoryFiles', ({ pullRequestId, headSha }) =>
    pullRequestFiles.listRepositoryFiles(pullRequestId, headSha),
  );
  handle('pullRequestFiles.getDiff', ({ pullRequestId, headSha, mergeBase, path, previousPath }) =>
    pullRequestFiles.getDiff(pullRequestId, headSha, mergeBase, path, previousPath),
  );

  handle('repositorySearch.search', (input) => repositorySearch.search(input));
  handle('pullRequestReviews.listThreads', ({ pullRequestId }) =>
    pullRequestReviews.listThreads(pullRequestId),
  );
  handle('pullRequestReviews.replyToThread', (reply) => pullRequestReviews.reply(reply));
  handle('pullRequestReviews.setThreadResolved', (change) =>
    pullRequestReviews.setThreadResolved(change),
  );
  handle('pullRequestReviews.submit', async (review) => {
    const result = await pullRequestReviews.submit(review);
    if (review.sendToAgent && result.status === 'submitted') agentRunner.wake();
    return result;
  });
  handle('pullRequestReviews.getQueued', ({ pullRequestId }) =>
    pullRequestReviews.getQueued(pullRequestId),
  );
  handle('agentTasks.list', () => listAgentTasks(db));
  handle('agentTasks.listActivity', ({ taskId }) => listActivity(db, taskId));
  handle('agentTasks.stop', async ({ taskId }) => {
    await agentRunner.stop(taskId);
    return null;
  });
  handle('agentTasks.forceStop', ({ taskId }) => {
    agentRunner.forceStop(taskId);
    return null;
  });
  handle('agentTasks.resume', ({ taskId }) => {
    agentRunner.resume(taskId);
    return null;
  });
  handle('agentTasks.move', ({ taskId, direction }) => {
    moveQueuedTask(db, taskId, direction);
    return null;
  });
  handle('agentTasks.push', async ({ taskId }) => {
    await agentPublisher.push(taskId);
    return null;
  });
  handle('agentTasks.changes', ({ taskId }) => agentPublisher.changes(taskId));
  handle('agentTasks.investigate', ({ taskId }) => {
    agentRunner.investigate(taskId);
    return null;
  });
  handle('agentTasks.answer', ({ questionId, answers }) => agentRunner.answer(questionId, answers));
  handle('pullRequestReviews.merge', (merge) => pullRequestReviews.merge(merge));
  handle('pullRequestReviews.deleteBranch', (branch) => pullRequestReviews.deleteBranch(branch));
  handle('pullRequestReviews.close', (close) => pullRequestReviews.close(close));

  handle('reviewDrafts.list', ({ pullRequestId }) => listReviewDrafts(db, pullRequestId));
  handle('reviewDrafts.create', (draft) => createReviewDraft(db, draft));
  handle('reviewDrafts.update', (draft) => updateReviewDraft(db, draft));
  handle('reviewDrafts.reattach', (move) => pullRequestReviews.reattachDrafts(move));
  handle('reviewDrafts.delete', ({ pullRequestId, id }) =>
    deleteReviewDraft(db, pullRequestId, id),
  );

  handle('reviewFindings.list', ({ pullRequestId }) => listReviewFindings(db, pullRequestId));
  handle('reviewFindings.screenshot', ({ id }) => getFindingScreenshot(db, id));
  handle('reviewFindings.create', (finding) => createReviewFinding(db, finding));
  handle('reviewFindings.update', (finding) => updateReviewFinding(db, finding));
  handle('reviewFindings.setResolution', (change) => setReviewFindingResolution(db, change));
  handle('reviewFindings.delete', ({ pullRequestId, id }) =>
    deleteReviewFinding(db, pullRequestId, id),
  );

  handle('fileReviewMarks.list', ({ pullRequestId }) => listFileReviewMarks(db, pullRequestId));
  handle('fileReviewMarks.set', (mark) => setFileReviewMark(db, mark));
  handle('reviewRounds.sync', ({ pullRequestId, headSha }) =>
    syncReviewRounds(db, pullRequestId, headSha),
  );
  handle('mergedPullRequests.get', ({ pullRequestId }) => getMergedPullRequest(db, pullRequestId));
  handle('reviewCompletions.get', ({ pullRequestId }) => getReviewCompletion(db, pullRequestId));
  handle('reviewCompletions.finish', ({ pullRequestId }) => finishReview(db, pullRequestId));
  handle('reviewSessions.get', ({ pullRequestId }) => getReviewSession(db, pullRequestId));
  handle('reviewSessions.save', (session) => saveReviewSession(db, session));
  handle('reviewSessions.getActive', () => getActiveReview(db));
  // Opening a review picks the character it earns XP for.
  handle('reviewSessions.setActive', ({ pullRequestId }) => {
    setActiveReview(db, pullRequestId);
    if (pullRequestId !== null) startReviewProgress(db, pullRequestId);
    return null;
  });
  handle('progression.get', () => getProgression(db));
  handle('progression.setActiveCharacter', ({ characterId }) =>
    setActiveCharacter(db, characterId),
  );
  handle('progression.setOutfit', ({ characterId, outfitId }) =>
    setOutfit(db, characterId, outfitId),
  );
  handle('progression.setWeapon', ({ characterId, weaponId }) =>
    setWeapon(db, characterId, weaponId),
  );
  handle('achievements.list', () => listAchievements(db));
  handle('progression.getStats', () => getProgressStats(db));
  handle('progression.listXp', ({ pullRequestId }) => listXpTransactions(db, pullRequestId));
  handle('progression.addReviewTime', ({ pullRequestId, ms }) => {
    addReviewTime(db, pullRequestId, ms);
    return null;
  });
}
