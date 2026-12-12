import { ReviewShortcutHelp } from '../app/ReviewShortcutHelp.tsx';
import { FileTreeResizeHandle } from '../app/FileTreeResizeHandle.tsx';
import { useTour } from '../hooks/useTour.ts';
import { TourGuide, TourPlanning } from '../app/Tour.tsx';
import type { TourStop, TourDepth, TourProvider } from '../../shared/contracts/tours.ts';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  ArrowLeft,
  Bookmark,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Maximize2,
  Minimize2,
  RefreshCw,
  Route as TourIcon,
} from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useSidebar } from '../app/SidebarContext.ts';
import { IconButton } from '../components/IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import { ChangedFiles } from '../app/ChangedFiles.tsx';
import { ClosePullRequestDialog } from '../app/ClosePullRequestDialog.tsx';
import { CreatePullRequestDialog } from '../app/CreatePullRequestDialog.tsx';
import { FinishLocalReviewMenu } from '../app/FinishLocalReviewMenu.tsx';
import { LocalReviewSummary } from '../app/LocalReviewSummary.tsx';
import { RemoveLocalReviewDialog } from '../app/RemoveLocalReviewDialog.tsx';
import { useEndLocalRound } from '../hooks/useLocalReviews.ts';
import { plural } from '../lib/plural.ts';
import { reviewPrompt } from '../lib/reviewPrompt.ts';
import { FinishReviewMenu } from '../app/FinishReviewMenu.tsx';
import type { ReviewVerdict } from '../../shared/contracts/pull-request-reviews.ts';
import type { PullRequestFile } from '../../shared/contracts/pull-request-files.ts';
import type { RepositorySearchMatch } from '../../shared/contracts/repository-search.ts';
import { RepositoryFiles } from '../app/RepositoryFiles.tsx';
import { ImageDiff } from '../app/ImageDiff.tsx';
import { DiffViewer, type DiffMode, type DiffViewerHandle } from '../app/DiffViewer.tsx';
import { pullRequestLabel, repositoryName } from '../app/repositoryName.ts';
import { Button } from '../components/Button/Button.tsx';
import { Panel } from '../components/Panel/Panel.tsx';
import { StatusPill } from '../components/StatusPill/StatusPill.tsx';
import { TabPanel, Tabs } from '../components/Tabs/Tabs.tsx';
import { ToggleGroup } from '../components/ToggleGroup/ToggleGroup.tsx';
import { usePullRequestFileDiff } from '../hooks/usePullRequestFiles.ts';
import { usePullRequests } from '../hooks/usePullRequests.ts';
import { useRepositories } from '../hooks/useRepositories.ts';
import { useFileSearch } from '../hooks/useFileSearch.ts';
import { matchesFilePath, type FileSearchMatch } from '../lib/fileSearch.ts';
import { useFileReviewStates } from '../hooks/useFileReviewStates.ts';
import {
  matchesFileReviewFilter,
  type FileReviewFilter,
  type FileReviewState,
} from '../lib/fileReview.ts';
import { findAccount, useGitHubAuth } from '../hooks/useGitHubAuth.ts';
import { useAgentTasks } from '../hooks/useAgentTasks.ts';
import { agentIsBusy, agentMergeWarning, agentStatus } from '../app/agentStatus.ts';
import { AgentReviewDialog } from '../app/AgentReviewDialog.tsx';
import { ReviewDialog } from '../app/ReviewDialog.tsx';
import { ReviewAgentPopup } from '../app/ReviewAgentPopup.tsx';
import type { ReviewLineReference } from '../../shared/contracts/review-questions.ts';
import { FindingsDialog } from '../app/FindingsDialog.tsx';
import { ReviewSummary } from '../app/ReviewSummary.tsx';
import { loadFindingScreenshot, useReviewFindings } from '../hooks/useReviewFindings.ts';
import { useQueuedReview } from '../hooks/useQueuedReview.ts';
import { useReviewCompletion } from '../hooks/useReviewCompletion.ts';
import { useReviewTime } from '../hooks/useReviewTime.ts';
import { useReviewChanges } from '../hooks/useReviewChanges.ts';
import { useDraftComposer } from '../hooks/useDraftComposer.ts';
import { useDraftPlacement } from '../hooks/useDraftPlacement.ts';
import { useReviewSession } from '../hooks/useReviewSession.ts';
import type { ReviewSession } from '../../shared/contracts/review-sessions.ts';
import { useReviewThreads } from '../hooks/useReviewThreads.ts';
import { useThreadActions } from '../hooks/useThreadActions.ts';
import { useSettings } from '../hooks/useSettings.ts';
import { orderForReview } from '../lib/supportFiles.ts';
import { useReviewMotions } from '../hooks/useReviewMotions.ts';
import { useReviewShortcuts } from '../hooks/useReviewShortcuts.ts';
import { defaultSettings, type ReviewAction } from '../../shared/contracts/settings.ts';
import { reviewShortcutLabel } from '../lib/reviewShortcuts.ts';
import { isMac } from '../lib/platform.ts';
import { collapseReason } from '../lib/collapsedFile.ts';
import styles from './review.module.css';
import type { SelectionBounds } from '../lib/reviewAgentPosition.ts';

type ReviewTab = 'summary' | 'changes';

export const Route = createFileRoute('/review/$pullRequestId')({
  // A review opens on its changes, because the Inbox already shows the summary.
  validateSearch: (search): { tab?: 'summary' } => ({
    tab: search.tab === 'summary' ? 'summary' : undefined,
  }),
  remountDeps: ({ params }) => params.pullRequestId,
  component: ReviewPage,
});

const noReviewStates: Record<string, FileReviewState> = {};

const modeOptions = [
  { value: 'split', label: 'Split' },
  { value: 'unified', label: 'Unified' },
] satisfies { value: DiffMode; label: string }[];

function ReviewPage() {
  const pullRequestId = Number(Route.useParams().pullRequestId);
  const navigate = useNavigate();
  const navigateReview = Route.useNavigate();
  const tab: ReviewTab = Route.useSearch().tab ?? 'changes';
  const changesActive = tab === 'changes';
  const [openedChanges, setOpenedChanges] = useState(changesActive);
  if (changesActive && !openedChanges) setOpenedChanges(true);
  const { data: pullRequestState, isPending } = usePullRequests(true);
  const { data: repositoryState } = useRepositories();
  const pullRequest = pullRequestState?.pullRequests.find((pull) => pull.id === pullRequestId);
  const { data: auth } = useGitHubAuth();
  const { data: agentTasks, isPending: agentsLoading, isError: agentsError } = useAgentTasks();
  // Tasks come newest first.
  const agentTask = agentTasks?.find((task) => task.pullRequestId === pullRequestId);
  const [filesWidth, setFilesWidth] = useState(300);
  const [resizingFiles, setResizingFiles] = useState(false);
  const [tourLayout, setTourLayout] = useState<'split' | 'stacked'>('split');
  // A tour has its own diff layout, so it starts unified and leaves the review's as it was.
  const [tourMode, setTourMode] = useState<DiffMode>('unified');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [agentReviewOpen, setAgentReviewOpen] = useState(false);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const [findingSelection, setFindingSelection] = useState<number | 'new'>();
  const [agentOpen, setAgentOpen] = useState(false);
  const [lineSelection, setLineSelection] = useState<{
    reference: ReviewLineReference;
    canComment: boolean;
    anchor?: SelectionBounds;
  }>();
  function openFinding(selection?: number | 'new') {
    setFindingSelection(selection);
    setFindingsOpen(true);
  }
  const [closeOpen, setCloseOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const endLocalRound = useEndLocalRound();
  // Says for a moment whether the feedback was copied.
  const [copyStatus, setCopyStatus] = useState<string>();
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(undefined), 4000);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  const [chosenVerdict, setChosenVerdict] = useState<ReviewVerdict>('approve');
  const openReviewDialog = (verdict: ReviewVerdict) => {
    setChosenVerdict(verdict);
    setReviewOpen(true);
  };
  const repository = repositoryState?.repositories.find(
    (item) => item.id === pullRequest?.repositoryId,
  );
  // The account this repository's reviews go out as.
  const reviewer = findAccount(auth, repository?.account?.login);

  const {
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
  } = useReviewChanges(pullRequestId, pullRequest);
  const changedFiles = shown.data?.files;
  const reviewSession = useReviewSession(pullRequestId);
  useReviewTime(pullRequestId);
  // Undefined until the saved session is read, then null when there was none.
  const [restored, setRestored] = useState<ReviewSession | null>();
  // The saved scroll position, until the reviewer picks another file.
  const [restoredScroll, setRestoredScroll] = useState<{ path: string; top: number }>();
  const [chosenPath, setChosenPath] = useState<string>();
  const [fileFilter, setFileFilter] = useState<FileReviewFilter>('all');
  const [fileSearch, setFileSearch] = useState('');
  const [fileFocus, setFileFocus] = useState<{
    target: 'tree' | 'search' | 'code' | undefined;
    id: number;
  }>({ target: undefined, id: 0 });
  const treeFocusRequest = fileFocus.target === 'tree' ? fileFocus.id : 0;
  const codeFocusRequest = fileFocus.target === 'code' ? fileFocus.id : 0;
  const repositorySearchRequest = fileFocus.target === 'search' ? fileFocus.id : 0;
  const search = useFileSearch(pullRequestId, shown.data, fileSearch);
  const searchTerm = fileSearch.trim().toLowerCase();
  const { reviewStates: markedStates, setReviewState: saveReviewState } = useFileReviewStates(
    pullRequestId,
    files.data,
  );
  const reviewStates = readOnlyView ? noReviewStates : markedStates;
  const { data: settings } = useSettings();
  const groupSupport = settings?.groupSupportFiles ?? defaultSettings.groupSupportFiles;
  const [supportOpen, setSupportOpen] = useState(false);
  const listedFiles = changedFiles?.filter(
    (file) =>
      matchesFileReviewFilter(reviewStates[file.path], fileFilter) &&
      (!searchTerm || matchesFilePath(file, searchTerm) || search.matches.has(file.path)),
  );
  // The files in the order the list shows them, so next and previous follow it. A collapsed
  // group of tests and generated files is skipped.
  const tour = useTour(
    files.data
      ? {
          pullRequestId,
          headSha: files.data.headSha,
          mergeBase: files.data.mergeBase,
        }
      : undefined,
  );
  const tourPaths = useMemo(
    () => (tour.open && view === 'all' ? tour.tour?.stops.map((stop) => stop.file) : undefined),
    [tour.open, tour.tour, view],
  );
  const visibleFiles =
    listedFiles && orderForReview(listedFiles, groupSupport, supportOpen, tourPaths);
  const reviewFindings = useReviewFindings(pullRequestId);
  const refreshFindings = reviewFindings.findings.refetch;
  useEffect(() => {
    if (agentTask?.status === 'completed') void refreshFindings();
  }, [agentTask?.id, agentTask?.status, agentTask?.finishedAt, refreshFindings]);
  const queuedReview = useQueuedReview(pullRequestId).data;
  const { finish: finishReview } = useReviewCompletion(pullRequestId);
  const roundFinished = round?.finishedAt != null;
  const findings = reviewFindings.findings.data ?? [];
  const unpublishedFindings = findings.filter((finding) => finding.publishedAt === null);
  const reviewThreads = useReviewThreads(pullRequestId, files.data?.headSha);
  // The discussions an agent reads. It skips outdated ones, since their code has changed.
  const openThreads =
    reviewThreads.data?.filter((thread) => !thread.resolved && !thread.outdated).length ?? 0;
  const threadActions = useThreadActions(pullRequestId);
  // A failure to reach GitHub reads like a refusal, so the thread shows it in place.
  const unreachable = {
    status: 'rejected',
    message: 'Could not reach GitHub. Try again.',
  } as const;
  const { reviewDrafts, currentDrafts, sendableDrafts } = useDraftPlacement(
    pullRequestId,
    files.data,
    changedFiles,
  );
  // Only GitHub limits comments to the lines of a diff.
  const local = pullRequest?.local;
  const feedbackDrafts = local
    ? (currentDrafts?.filter((draft) => !draft.outdated) ?? [])
    : sendableDrafts;
  const [mode, setMode] = useState<DiffMode>('split');
  if (restored === undefined && reviewSession.session.isFetched) {
    const saved = reviewSession.session.data ?? null;
    setRestored(saved);
    if (saved?.selectedPath) {
      setChosenPath(saved.selectedPath);
      setRestoredScroll({ path: saved.selectedPath, top: saved.scrollTop });
    }
    if (saved) setMode(saved.diffMode);
    if (saved?.view) setChosenView(saved.view);
  }
  const { filesCollapsed, setFilesCollapsed, zen, toggleZen } = useSidebar();

  function changeTab(next: ReviewTab) {
    if (next === 'summary' && zen) toggleZen();
    void navigateReview({ search: { tab: next === 'summary' ? next : undefined }, replace: true });
  }

  const leader = settings?.reviewLeader ?? defaultSettings.reviewLeader;
  const reviewKeys = settings?.reviewKeys ?? defaultSettings.reviewKeys;
  const shortcut = (action: ReviewAction) => reviewShortcutLabel(leader, reviewKeys[action], isMac);
  const diffViewer = useRef<DiffViewerHandle>(null);
  // The toggle moves to the other panel, so it is a new element and takes focus back after a click.
  const refocusFilesToggle = useRef(false);
  useEffect(() => {
    if (!refocusFilesToggle.current) return;
    refocusFilesToggle.current = false;
    document.getElementById('review-files-toggle')?.focus();
  }, [filesCollapsed]);
  useEffect(() => {
    setFilesCollapsed(false);
  }, [setFilesCollapsed]);

  // Restoring the unified layout opens the file tree, as choosing it does.
  const restoredUnified = restored?.diffMode === 'unified';
  useEffect(() => {
    if (!restoredUnified) return;
    setFilesCollapsed(false);
  }, [restoredUnified, setFilesCollapsed]);

  function changeMode(next: DiffMode) {
    if (tourStop) setTourMode(next);
    else setMode(next);
    setFilesCollapsed(next === 'split');
  }
  const changedSelection =
    restored === undefined
      ? undefined
      : (visibleFiles?.find((file) => file.path === chosenPath) ?? visibleFiles?.[0]);
  const browsedFile: PullRequestFile | undefined =
    browsing && chosenPath !== undefined
      ? (files.data?.files.find((file) => file.path === chosenPath) ?? {
          path: chosenPath,
          blobSha: '',
          previousPath: null,
          status: 'modified',
          additions: 0,
          deletions: 0,
          hunks: null,
        })
      : undefined;
  const selected = browsing ? browsedFile : changedSelection;
  // A file the pull request leaves alone is the same on both sides, so one side is enough.
  const unchanged =
    browsedFile !== undefined && !files.data?.files.some((file) => file.path === browsedFile.path);
  const selectedIndex = visibleFiles?.findIndex((file) => file.path === selected?.path) ?? -1;
  const previousFile = visibleFiles?.[selectedIndex - 1];
  const nextFile = selectedIndex >= 0 ? visibleFiles?.[selectedIndex + 1] : undefined;
  const reviewState = selected ? reviewStates[selected.path] : undefined;
  // Continue includes collapsed support files, so unfinished tests are never stranded.
  const reviewOrder = orderForReview(changedFiles ?? [], groupSupport, true, tourPaths);
  const currentReviewIndex = reviewOrder.findIndex((file) => file.path === selected?.path);
  const nextUnreviewed = [
    ...reviewOrder.slice(currentReviewIndex + 1),
    ...reviewOrder.slice(0, Math.max(0, currentReviewIndex)),
  ].find((file) => markedStates[file.path] !== 'approved');
  function continueReview() {
    if (!nextUnreviewed) return;
    saveOpenComment(() => {
      setFileFilter('all');
      setFileSearch('');
      setSupportOpen(true);
      setBrowsing(false);
      selectTourFile(nextUnreviewed.path);
    });
  }

  function selectFile(path: string) {
    setChosenPath(path);
    setRestoredScroll(undefined);
  }

  const tourStop = tour.open ? tour.tour?.stops[tour.index] : undefined;
  const [tourVisit, setTourVisit] = useState(0);

  function visitTourStop(stop: TourStop) {
    setChosenView('all');
    setBrowsing(false);
    setFileFilter('all');
    setFileSearch('');
    setExpandedPaths((paths) => new Set(paths).add(stop.file));
    selectFile(stop.file);
    setTourVisit((visit) => visit + 1);
  }

  function startTour() {
    changeTab('changes');
    saveOpenComment(() => {
      void tour.prepare();
    });
  }

  function planTour(depth: TourDepth, provider: TourProvider, resumeId?: number) {
    void tour.start(visitTourStop, depth, provider, resumeId);
  }

  function stepTour(index: number) {
    const stop = tour.tour?.stops[index];
    if (!stop) return;
    saveOpenComment(() => {
      tour.setIndex(index);
      visitTourStop(stop);
    });
  }

  function selectTourFile(path: string) {
    const firstStop = tourPaths
      ? tour.tour?.stops.findIndex((stop) => stop.file === path)
      : undefined;
    if (firstStop !== undefined && firstStop >= 0) stepTour(firstStop);
    else selectFile(path);
  }

  const selectedPath = selected?.path;
  const initialScrollTop =
    restoredScroll && restoredScroll.path === selectedPath ? restoredScroll.top : 0;
  const saveSession = reviewSession.save;
  const sessionReady = restored !== undefined;
  // Only a new file or layout is saved here. Scrolling saves itself.
  const saveSelection = useEffectEvent((path: string) =>
    saveSession({
      selectedPath: path,
      scrollTop: initialScrollTop,
      diffMode: mode,
      view: chosenView ?? null,
    }),
  );
  useEffect(() => {
    if (openedChanges && sessionReady && selectedPath !== undefined) saveSelection(selectedPath);
  }, [openedChanges, sessionReady, selectedPath, mode, chosenView]);

  const [approvalNotice, setApprovalNotice] = useState<{
    path: string;
    previous: FileReviewState | undefined;
    blobSha: string;
  }>();
  const [noticePaused, setNoticePaused] = useState(false);
  useEffect(() => {
    if (!approvalNotice || noticePaused) return;
    const timeout = setTimeout(() => setApprovalNotice(undefined), 7000);
    return () => clearTimeout(timeout);
  }, [approvalNotice, noticePaused]);
  function setReviewState(path: string, state: FileReviewState | undefined) {
    const previous = markedStates[path];
    const blobSha = files.data?.files.find((file) => file.path === path)?.blobSha;
    if (state === 'approved' && previous !== state && blobSha) {
      setNoticePaused(false);
      setApprovalNotice({ path, previous, blobSha });
    } else if (approvalNotice?.path === path) setApprovalNotice(undefined);
    saveReviewState(path, state);
  }
  function undoApproval() {
    if (!approvalNotice) return;
    const { path, previous, blobSha } = approvalNotice;
    if (
      markedStates[path] === 'approved' &&
      files.data?.files.some((file) => file.path === path && file.blobSha === blobSha)
    ) {
      saveReviewState(path, previous);
    }
    setApprovalNotice(undefined);
    setNoticePaused(false);
    if (document.activeElement?.closest('[data-approval-notice]')) {
      setFileFocus((current) => ({ target: 'tree', id: current.id + 1 }));
    }
  }

  function toggleReviewState(state: FileReviewState) {
    if (!selected || readOnlyView) return;
    const nextState = reviewState === state ? undefined : state;
    setReviewState(selected.path, nextState);
    if (nextState && nextFile) selectFile(nextFile.path);
  }

  const treeApprovalFocus = useRef<{ path?: string }>(undefined);
  useEffect(() => {
    const pending = treeApprovalFocus.current;
    if (!pending) return;
    treeApprovalFocus.current = undefined;
    const panel = document.getElementById('review-files');
    const next = [
      ...(panel?.querySelectorAll<HTMLButtonElement>('button[data-file-path]') ?? []),
    ].find((button) => button.dataset.filePath === pending.path);
    (next ?? panel?.querySelector<HTMLElement>('[role="checkbox"]'))?.focus();
  }, [markedStates, listedFiles]);

  function approveFromKeyboard() {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !focused.closest('#review-files')) {
      toggleReviewState('approved');
      return;
    }
    setFileFocus((current) =>
      current.target === 'code' ? { ...current, target: undefined } : current,
    );
    const path = focused.closest<HTMLElement>('[data-file-path]')?.dataset.filePath;
    if (!path || readOnlyView || !changedFiles?.some((file) => file.path === path)) return;
    const nextState = markedStates[path] === 'approved' ? undefined : 'approved';
    if (!matchesFileReviewFilter(nextState, fileFilter)) {
      const index = visibleFiles?.findIndex((file) => file.path === path) ?? -1;
      treeApprovalFocus.current = {
        path: visibleFiles?.[index + 1]?.path ?? visibleFiles?.[index - 1]?.path,
      };
    }
    setReviewState(path, nextState);
  }

  useReviewShortcuts(
    leader,
    reviewKeys,
    {
      approve: approveFromKeyboard,
      flag: () => toggleReviewState('flagged'),
      comment: () => diffViewer.current?.commentOnSelection(),
      tree: () => setFilesCollapsed((value) => !value),
      next: () => {
        if (nextFile) selectFile(nextFile.path);
      },
      previous: () => {
        if (previousFile) selectFile(previousFile.path);
      },
      zen: toggleZen,
    },
    {
      start: (direction) => diffViewer.current?.startScroll(direction),
      stop: () => diffViewer.current?.stopScroll(),
      cancel: () => diffViewer.current?.cancelScroll(),
    },
    tour.open ? tour.close : zen ? toggleZen : undefined,
    changesActive,
  );

  useReviewMotions({
    enabled: !isPending && pullRequest !== undefined,
    onRepositorySearch: () => {
      changeTab('changes');
      if (zen) toggleZen();
      setFilesCollapsed(false);
      setBrowsing(true);
      setFileFocus((current) => ({ target: 'search', id: current.id + 1 }));
    },
    onFocusFiles: () => {
      changeTab('changes');
      if (zen) toggleZen();
      setFilesCollapsed(false);
      setFileFilter('all');
      setFileSearch('');
      setSupportOpen(true);
      setFileFocus((current) => ({ target: 'tree', id: current.id + 1 }));
    },
    onFocusCode: () => {
      changeTab('changes');
      setFileFocus((current) => ({ target: 'code', id: current.id + 1 }));
    },
    onBoundary: (edge) => {
      if (changesActive) diffViewer.current?.jumpBoundary(edge);
    },
    onChangeJump: (direction) => {
      if (changesActive) diffViewer.current?.jumpChange(direction);
    },
    onHelp: () => setShortcutsOpen(true),
    onPageScroll: (direction) => {
      if (changesActive) diffViewer.current?.scrollPage(direction);
    },
  });

  // The match of a text search of the repository that is open, so the diff shows its line.
  const [repositoryMatch, setRepositoryMatch] = useState<{
    match: RepositorySearchMatch;
    query: string;
  }>();
  const openMatch = repositoryMatch?.match.path === selected?.path ? repositoryMatch : undefined;
  const openMatchInFile = useMemo<FileSearchMatch | undefined>(
    () =>
      openMatch && {
        side: 'modified',
        line: openMatch.match.line,
        preview: openMatch.match.preview,
      },
    [openMatch],
  );

  const unifiedOnly = selected?.status === 'added' || unchanged;
  const effectiveMode = unifiedOnly ? 'unified' : tourStop ? tourMode : mode;
  // Generated and large files wait for the reviewer, so their diffs are not read before then.
  const [expandedPaths, setExpandedPaths] = useState<ReadonlySet<string>>(new Set());
  const collapsedReason =
    selected && !expandedPaths.has(selected.path) ? collapseReason(selected) : undefined;
  const diff = usePullRequestFileDiff(
    pullRequestId,
    browsing ? files.data : shown.data,
    !openedChanges || collapsedReason ? undefined : selected?.path,
    selected?.previousPath ?? null,
  );

  const { composer, changeComposer, saveComposer, saveOpenComment } = useDraftComposer(
    pullRequestId,
    files.data,
    reviewDrafts,
    selectFile,
  );

  const reference = lineSelection?.reference;
  const diffSnapshot = browsing ? files.data : shown.data;
  const matchesReference =
    reference &&
    changesActive &&
    selected?.path === reference.path &&
    diffSnapshot?.headSha === reference.headSha &&
    diffSnapshot?.mergeBase === reference.mergeBase &&
    !(effectiveMode === 'unified' && reference.side === 'original');
  const agentHidden =
    zen ||
    tour.open ||
    findingsOpen ||
    closeOpen ||
    reviewOpen ||
    agentReviewOpen ||
    removeOpen ||
    createOpen;
  const canCommentOnReference = matchesReference && lineSelection?.canComment && !readOnlyView;

  function openAgentForLines(
    side: ReviewLineReference['side'],
    first: number,
    last: number,
    canComment: boolean,
    anchor?: SelectionBounds,
  ) {
    if (!changesActive || zen || tour.open || !selected || !diffSnapshot) return;
    setLineSelection({
      reference: {
        pullRequestId,
        headSha: diffSnapshot.headSha,
        mergeBase: diffSnapshot.mergeBase,
        path: selected.path,
        previousPath: selected.previousPath,
        side,
        first,
        last,
      },
      canComment,
      anchor,
    });
    setAgentOpen(true);
  }

  function commentOnReference() {
    if (!reference || !canCommentOnReference) return;
    changeComposer({
      path: reference.path,
      side: reference.side,
      ...(reference.first < reference.last && { startLine: reference.first }),
      line: reference.last,
      body: '',
    });
  }

  const back = (
    <Button
      variant="plain"
      size="sm"
      iconStart={<ArrowLeft aria-hidden />}
      onClick={() => void navigate({ to: '/inbox' })}
    >
      Inbox
    </Button>
  );

  if (!pullRequest) {
    return (
      <div className={styles.page}>
        <div className={styles.header}>{back}</div>
        <p className={styles.message}>
          {isPending ? 'Loading…' : 'This pull request is no longer open or monitored.'}
        </p>
      </div>
    );
  }

  let diffMessage: string | undefined;
  if (collapsedReason) diffMessage = undefined;
  else if (diff.isPending && selected) diffMessage = 'Loading the file…';
  else if (diff.isError) diffMessage = 'Could not load the file. Try again later.';
  else if (diff.data?.unavailable === 'binary') diffMessage = 'This file is binary.';
  else if (diff.data?.unavailable === 'too-large') diffMessage = 'This file is too large to show.';
  else if (!selected && !shown.isPending && restored !== undefined)
    diffMessage = search.searching
      ? 'Searching file contents…'
      : searchTerm
        ? 'No files match this search and filter.'
        : fileFilter === 'all'
          ? 'There are no files to show.'
          : 'No files match this filter.';

  // Open, the toggle sits inside the files panel. Closed, it sits inside the review panel.
  const filesToggle = (
    <IconButton
      id="review-files-toggle"
      className={cx(styles.treeToggle, filesCollapsed && styles.treeToggleClosed)}
      variant="plain"
      size="sm"
      icon={filesCollapsed ? <ChevronRight /> : <ChevronLeft />}
      label={filesCollapsed ? 'Expand changed files' : 'Collapse changed files'}
      shortcut={shortcut('tree')}
      aria-expanded={!filesCollapsed}
      aria-controls="review-files"
      onClick={() => {
        refocusFilesToggle.current = true;
        setFilesCollapsed((value) => !value);
      }}
    />
  );

  const agentBusy = agentIsBusy(agentTask);
  const label = repository ? repositoryName(repository) : 'Repository';
  const filesApproved =
    files.data?.files.filter((file) => markedStates[file.path] === 'approved').length ?? 0;
  // The branch was merged or its changes were undone.
  const nothingLeft = local !== undefined && files.data?.files.length === 0;

  async function copyPrompt() {
    if (!pullRequest || !files.data) return;
    try {
      // An edited comment was just saved, so the drafts are read again.
      const { data: drafts = [] } = await reviewDrafts.drafts.refetch({ throwOnError: true });
      const { headSha, mergeBase } = files.data;
      const current = drafts.filter(
        (draft) => !draft.outdated && draft.headSha === headSha && draft.mergeBase === mergeBase,
      );
      await navigator.clipboard.writeText(
        reviewPrompt(pullRequest.headBranch, current, unpublishedFindings),
      );
      await endLocalRound.mutateAsync({ pullRequestId, headSha });
      setCopyStatus('Prompt copied');
    } catch {
      setCopyStatus('Could not copy the prompt');
    }
  }
  const ownPullRequest =
    reviewer !== undefined &&
    reviewer.login.toLowerCase() === pullRequest.author?.login.toLowerCase();

  const finishAction = local ? (
    <FinishLocalReviewMenu
      variant={changesActive ? 'plain' : 'primary'}
      roundNumber={round?.number}
      filesApproved={filesApproved}
      filesTotal={files.data?.files.length ?? 0}
      draftCount={feedbackDrafts.length}
      findingCount={unpublishedFindings.length}
      openFindingCount={findings.filter((finding) => finding.resolution === 'open').length}
      ready={files.data !== undefined}
      hasFolder={local.folder !== null && !local.missing}
      hasGitHub={repository?.github != null}
      agentBusy={agentBusy}
      onSendToAgent={() => saveOpenComment(() => setAgentReviewOpen(true))}
      onCopyPrompt={() => saveOpenComment(() => void copyPrompt())}
      onCreatePullRequest={() => saveOpenComment(() => setCreateOpen(true))}
      onRemove={() => setRemoveOpen(true)}
    />
  ) : (
    <FinishReviewMenu
      variant={changesActive ? 'plain' : 'primary'}
      roundNumber={round?.number}
      filesApproved={filesApproved}
      filesTotal={files.data?.files.length ?? 0}
      draftCount={sendableDrafts.length}
      findingCount={unpublishedFindings.length}
      openThreads={openThreads}
      ownPullRequest={ownPullRequest}
      canSubmit={files.data !== undefined}
      agentBusy={agentBusy}
      mergeWarning={agentMergeWarning(agentTask)}
      roundFinished={roundFinished}
      canFinish={!rounds.isPending && !roundFinished && !finishReview.isPending}
      onVerdict={(verdict) => saveOpenComment(() => openReviewDialog(verdict))}
      onMerge={() => saveOpenComment(() => openReviewDialog('comment'))}
      onSendToAgent={() => saveOpenComment(() => setAgentReviewOpen(true))}
      onFinish={() => finishReview.mutate()}
      onClose={() => setCloseOpen(true)}
    />
  );

  const reviewActions = (
    <div className={styles.headerActions}>
      {local && (
        <span role="status" className={styles.queued}>
          {copyStatus}
        </span>
      )}
      {agentTask && <StatusPill status={agentStatus[agentTask.status]} />}
      {queuedReview && (
        <span role="status" className={styles.queued}>
          Review waiting to send
        </span>
      )}
      <span role="status" className={styles.newCommits}>
        {newCommits &&
          (!local
            ? 'New commits'
            : changedOnDisk
              ? `${plural(changedOnDisk, 'file')} changed on disk`
              : 'Files changed on disk')}
      </span>
      {newCommits && (
        <Button size="sm" iconStart={<RefreshCw aria-hidden />} onClick={showNewCommits}>
          {local ? 'Show Changes' : 'Show new commits'}
        </Button>
      )}
      {changesActive && tourStop && (
        <ToggleGroup
          aria-label="Tour layout"
          size="sm"
          value={tourLayout}
          onValueChange={setTourLayout}
          options={[
            { value: 'split', label: 'Split' },
            { value: 'stacked', label: 'Stacked' },
          ]}
        />
      )}
      <Button
        size="sm"
        variant="plain"
        iconStart={<TourIcon aria-hidden />}
        disabled={!files.data || tour.planning || nothingLeft}
        selected={tour.open}
        aria-keyshortcuts={tour.open ? 'Escape' : undefined}
        title={tour.open ? 'Exit tour (Esc)' : undefined}
        onClick={tour.open ? tour.close : startTour}
      >
        {tour.open ? 'Exit tour' : 'Start tour'}
      </Button>
      {(!changesActive || readOnlyView || tour.open || tour.planning || nothingLeft) &&
        finishAction}
    </div>
  );

  const agentPopup = (
    <ReviewAgentPopup
      inline={changesActive && !readOnlyView && !tour.open && !tour.planning && !nothingLeft}
      open={agentOpen}
      onOpenChange={setAgentOpen}
      hidden={agentHidden}
      pullRequestLabel={
        local ? `${label} ${pullRequest.headBranch}` : pullRequestLabel(pullRequest, label)
      }
      local={local !== undefined}
      context={
        files.data && {
          pullRequestId,
          headSha: files.data.headSha,
          mergeBase: files.data.mergeBase,
          ...(changesActive &&
            selected && { path: selected.path, previousPath: selected.previousPath }),
        }
      }
      reference={reference}
      selectionAnchor={matchesReference ? lineSelection?.anchor : undefined}
      onComment={canCommentOnReference ? commentOnReference : undefined}
      task={agentTask}
      agentsLoading={agentsLoading}
      agentsError={agentsError}
      findings={findings}
      findingsLoading={reviewFindings.findings.isPending}
      findingsError={reviewFindings.findings.isError}
      onOpenFinding={openFinding}
    />
  );

  return (
    <Tabs<ReviewTab>
      className={cx(styles.page, styles.reviewTabs)}
      aria-label={local ? 'Branch' : 'Pull request'}
      size="sm"
      value={tab}
      onValueChange={changeTab}
      items={[
        { value: 'summary', label: 'Summary' },
        { value: 'changes', label: 'Changes', count: files.data?.files.length },
      ]}
    >
      {(navigation) => (
        <>
          {shortcutsOpen && (
            <ReviewShortcutHelp
              leader={leader}
              keys={reviewKeys}
              onClose={() => setShortcutsOpen(false)}
            />
          )}
          {approvalNotice && markedStates[approvalNotice.path] === 'approved' && (
            <div
              data-approval-notice
              className={styles.approvalNotice}
              onPointerEnter={() => setNoticePaused(true)}
              onPointerLeave={() => setNoticePaused(false)}
              onFocusCapture={() => setNoticePaused(true)}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setNoticePaused(false);
              }}
            >
              <span role="status">
                Approved <strong title={approvalNotice.path}>{approvalNotice.path}</strong>
              </span>
              <Button size="sm" variant="plain" onClick={undoApproval}>
                Undo
              </Button>
            </div>
          )}
          {findingsOpen && (
            <FindingsDialog
              initialSelection={findingSelection}
              open={findingsOpen}
              onOpenChange={setFindingsOpen}
              findings={findings}
              loadScreenshot={loadFindingScreenshot}
              onSave={({ id, ...finding }) =>
                id === undefined
                  ? reviewFindings.create.mutateAsync({ pullRequestId, ...finding })
                  : reviewFindings.update.mutateAsync({ pullRequestId, id, ...finding })
              }
              onSetResolution={(id, resolution) =>
                reviewFindings.setResolution.mutateAsync({ pullRequestId, id, resolution })
              }
              onDelete={(id) => reviewFindings.remove.mutateAsync(id)}
            />
          )}
          <ClosePullRequestDialog
            open={closeOpen}
            onOpenChange={setCloseOpen}
            pullRequestId={pullRequestId}
            number={pullRequest.number}
            agentBusy={agentBusy}
            onClosed={() => void navigate({ to: '/inbox' })}
          />
          {removeOpen && (
            <RemoveLocalReviewDialog
              pullRequestId={pullRequestId}
              branch={pullRequest.title}
              onClose={() => setRemoveOpen(false)}
              onRemoved={() => void navigate({ to: '/inbox' })}
            />
          )}
          {createOpen && files.data && commits.data && (
            <CreatePullRequestDialog
              pullRequest={pullRequest}
              repository={label}
              headSha={files.data.headSha}
              commits={commits.data}
              onClose={() => setCreateOpen(false)}
            />
          )}
          {files.data && (
            <>
              <AgentReviewDialog
                local={local !== undefined}
                open={agentReviewOpen}
                onOpenChange={setAgentReviewOpen}
                pullRequestId={pullRequestId}
                headSha={files.data.headSha}
                mergeBase={files.data.mergeBase}
                draftIds={feedbackDrafts.map((draft) => draft.id)}
                draftsOutsideDiff={(currentDrafts?.length ?? 0) - feedbackDrafts.length}
                findingIds={unpublishedFindings.map((finding) => finding.id)}
                openThreads={openThreads}
                onDone={() => void navigate({ to: '/inbox' })}
              />
              <ReviewDialog
                open={reviewOpen}
                onOpenChange={setReviewOpen}
                pullRequestId={pullRequestId}
                pullRequestUrl={pullRequest.url}
                headSha={files.data.headSha}
                mergeBase={files.data.mergeBase}
                draftIds={sendableDrafts.map((draft) => draft.id)}
                draftsOutsideDiff={(currentDrafts?.length ?? 0) - sendableDrafts.length}
                findingIds={unpublishedFindings.map((finding) => finding.id)}
                chosenVerdict={chosenVerdict}
                onVerdictChange={setChosenVerdict}
                ownPullRequest={ownPullRequest}
                agentTask={agentTask}
                onDone={({ merged }) =>
                  void navigate(
                    merged
                      ? {
                          to: '/post-merge/$pullRequestId',
                          params: { pullRequestId: String(pullRequestId) },
                        }
                      : { to: '/inbox' },
                  )
                }
              />
            </>
          )}
          <div
            className={cx(
              styles.workspace,
              resizingFiles && styles.resizing,
              filesCollapsed && styles.filesCollapsed,
            )}
            style={{ '--files-width': `${filesWidth}px` } as CSSProperties}
          >
            <div
              className={styles.filesSlot}
              onFocusCapture={() =>
                setFileFocus((current) =>
                  current.target === 'code' ? { ...current, target: undefined } : current,
                )
              }
              inert={filesCollapsed}
              aria-hidden={filesCollapsed || undefined}
            >
              {!filesCollapsed && filesToggle}
              {browsing ? (
                <RepositoryFiles
                  searchFocusRequest={repositorySearchRequest}
                  treeFocusRequest={treeFocusRequest}
                  id="review-files"
                  className={styles.files}
                  navigation={
                    filesCollapsed ? undefined : (
                      <>
                        {navigation}
                        {local && (
                          <div className={styles.localIdentity}>
                            <StatusPill status="local" />
                            <span className={styles.localBranch} title={pullRequest.headBranch}>
                              {pullRequest.headBranch}
                            </span>
                          </div>
                        )}
                      </>
                    )
                  }
                  paths={repositoryFiles.data?.paths}
                  truncated={repositoryFiles.data?.truncated ?? false}
                  error={repositoryFiles.isError}
                  selectedPath={selected?.path}
                  onSelect={(path) => {
                    changeTab('changes');
                    selectFile(path);
                  }}
                  pullRequestId={pullRequestId}
                  headSha={files.data?.headSha}
                  selectedMatch={openMatch?.match}
                  onSelectMatch={(match, query) => {
                    selectFile(match.path);
                    setRepositoryMatch({ match, query });
                  }}
                  onBrowseChange={(next) => {
                    setBrowsing(next);
                    setFileFocus((current) => ({ ...current, target: undefined }));
                  }}
                />
              ) : (
                <ChangedFiles
                  focusRequest={treeFocusRequest}
                  id="review-files"
                  className={styles.files}
                  navigation={
                    filesCollapsed ? undefined : (
                      <>
                        <div className={styles.reviewIdentity}>
                          <span>
                            {label}
                            {!local && ` #${pullRequest.number}`}
                          </span>
                          <strong title={pullRequest.title}>{pullRequest.title}</strong>
                          <span className={styles.identityBranch}>
                            {pullRequest.headBranch} → {pullRequest.baseBranch}
                          </span>
                        </div>
                        {navigation}
                      </>
                    )
                  }
                  files={listedFiles}
                  groupSupport={groupSupport}
                  tourPaths={tourPaths}
                  supportOpen={supportOpen}
                  onSupportOpenChange={setSupportOpen}
                  totalFiles={changedFiles?.length}
                  reviewStates={reviewStates}
                  reviewedFiles={filesApproved}
                  reviewTotal={files.data?.files.length}
                  onReviewedChange={
                    readOnlyView
                      ? undefined
                      : (path, reviewed) => setReviewState(path, reviewed ? 'approved' : undefined)
                  }
                  filter={fileFilter}
                  onFilterChange={setFileFilter}
                  searchQuery={fileSearch}
                  onSearchChange={setFileSearch}
                  searchMatches={search.matches}
                  searching={search.searching}
                  searchFailed={search.failed}
                  searchSkipped={search.skipped}
                  commits={commits.data}
                  hasUncommitted={hasUncommitted}
                  hasLastReview={baselineSha !== undefined}
                  commitSha={view === 'all' ? undefined : view}
                  onCommitChange={(sha) => setChosenView(sha ?? 'all')}
                  loading={shown.isPending}
                  error={shown.isError}
                  selectedPath={selected?.path}
                  onSelect={(path) => {
                    changeTab('changes');
                    selectTourFile(path);
                  }}
                  onBrowseChange={(next) => {
                    setBrowsing(next);
                    setFileFocus((current) => ({ ...current, target: undefined }));
                  }}
                />
              )}
              {!filesCollapsed && (
                <FileTreeResizeHandle
                  width={filesWidth}
                  onResize={setFilesWidth}
                  onDraggingChange={setResizingFiles}
                />
              )}
            </div>
            <div className={styles.mainSlot}>
              <TabPanel value="summary" className={styles.summaryPanel} keepMounted>
                {!changesActive && (
                  <header className={styles.summaryHeader}>
                    {filesCollapsed && (
                      <div className={styles.collapsedNavigation}>{navigation}</div>
                    )}
                    {filesCollapsed && filesToggle}
                    <span className={styles.filename}>Pull request summary</span>
                    {reviewActions}
                  </header>
                )}
                {local ? (
                  <LocalReviewSummary
                    pullRequest={pullRequest}
                    local={local}
                    repository={label}
                    roundNumber={round?.number}
                    commits={commits.data}
                  />
                ) : (
                  <ReviewSummary
                    active={!changesActive}
                    pullRequest={pullRequest}
                    repository={label}
                    roundNumber={round?.number}
                    commits={commits.data}
                  />
                )}
              </TabPanel>
              <TabPanel value="changes" className={styles.changesPanel} keepMounted>
                {openedChanges &&
                  (nothingLeft ? (
                    <Panel className={styles.nothingLeft}>
                      <h2 className="title-2">No changes to review</h2>
                      <p className={styles.message}>
                        {pullRequest.headBranch} now matches {pullRequest.baseBranch}. New changes
                        show up here on their own.
                      </p>
                      <div className={styles.nothingLeftActions}>
                        <Button onClick={() => void navigate({ to: '/inbox' })}>
                          Back to Inbox
                        </Button>
                        <Button variant="plain" onClick={() => setRemoveOpen(true)}>
                          Remove from Inbox
                        </Button>
                      </div>
                    </Panel>
                  ) : tour.open && !tour.tour ? (
                    <div className={styles.planning}>
                      <div className={styles.headerActions}>
                        {filesCollapsed && changesActive && (
                          <div className={styles.collapsedNavigation}>{navigation}</div>
                        )}
                        {changesActive && reviewActions}
                      </div>
                      <TourPlanning state={tour} onRetry={startTour} onContinue={planTour} />
                    </div>
                  ) : (
                    <Panel className={styles.diff} padding="sm" aria-labelledby="review-file-title">
                      {filesCollapsed && changesActive && filesToggle}
                      <header className={styles.diffHeader}>
                        <div className={styles.diffTitleRow}>
                          {filesCollapsed && changesActive && (
                            <div className={styles.collapsedNavigation}>{navigation}</div>
                          )}
                          <h2 id="review-file-title" className={styles.filename}>
                            {selected?.path ?? 'Diff'}
                          </h2>
                          {changesActive && reviewActions}
                        </div>
                        <div className={styles.diffActions}>
                          <IconButton
                            variant="plain"
                            size="sm"
                            icon={<ArrowLeft />}
                            label="Previous file"
                            shortcut={shortcut('previous')}
                            disabled={!previousFile}
                            onClick={() => previousFile && selectFile(previousFile.path)}
                          />
                          <IconButton
                            variant="plain"
                            size="sm"
                            icon={<ArrowRight />}
                            label="Next file"
                            shortcut={shortcut('next')}
                            disabled={!nextFile}
                            onClick={() => nextFile && selectFile(nextFile.path)}
                          />
                          <IconButton
                            className={styles.reviewAction}
                            variant="plain"
                            tone="success"
                            size="sm"
                            icon={<Check />}
                            label={
                              reviewState === 'approved' ? 'Remove file approval' : 'Approve file'
                            }
                            shortcut={shortcut('approve')}
                            selected={reviewState === 'approved'}
                            disabled={!selected || readOnlyView}
                            onClick={() => toggleReviewState('approved')}
                          />
                          <IconButton
                            className={styles.reviewAction}
                            variant="plain"
                            tone="warning"
                            size="sm"
                            icon={<Flag className={styles.flagIcon} />}
                            label={reviewState === 'flagged' ? 'Remove file flag' : 'Flag file'}
                            shortcut={shortcut('flag')}
                            selected={reviewState === 'flagged'}
                            disabled={!selected || readOnlyView}
                            onClick={() => toggleReviewState('flagged')}
                          />
                          <IconButton
                            variant="plain"
                            size="sm"
                            icon={zen ? <Minimize2 /> : <Maximize2 />}
                            label={zen ? 'Exit Zen mode' : 'Enter Zen mode'}
                            shortcut={shortcut('zen')}
                            selected={zen}
                            onClick={toggleZen}
                          />
                          <ToggleGroup
                            aria-label="Diff layout"
                            size="sm"
                            options={modeOptions.map((option) => ({
                              ...option,
                              disabled: unifiedOnly && option.value === 'split',
                            }))}
                            value={effectiveMode}
                            onValueChange={changeMode}
                          />
                        </div>
                      </header>
                      <div
                        className={cx(
                          styles.diffContent,
                          tourStop && styles.tourContent,
                          tourStop && tourLayout === 'split' && styles.tourSplit,
                        )}
                      >
                        {tourStop && (
                          <TourGuide
                            state={tour}
                            layout={tourLayout}
                            atStop={selected?.path === tourStop.file && !readOnlyView}
                            onStep={stepTour}
                          />
                        )}
                        <div className={styles.diffBody}>
                          {collapsedReason && selected ? (
                            <div className={styles.collapsed}>
                              <p className={styles.message}>
                                {collapsedReason === 'generated'
                                  ? 'This file looks generated, so its diff is collapsed.'
                                  : 'This diff is large, so it is collapsed.'}
                              </p>
                              <Button
                                size="sm"
                                onClick={() =>
                                  setExpandedPaths((paths) => new Set(paths).add(selected.path))
                                }
                              >
                                Show diff
                              </Button>
                            </div>
                          ) : diffMessage ? (
                            <p className={styles.message}>{diffMessage}</p>
                          ) : (
                            selected &&
                            diff.data &&
                            (diff.data.images ? (
                              <ImageDiff
                                path={selected.path}
                                original={diff.data.images.original}
                                modified={diff.data.images.modified}
                              />
                            ) : (
                              <DiffViewer
                                focusRequest={changesActive ? codeFocusRequest : 0}
                                ref={diffViewer}
                                onSelectLines={!zen && !tour.open ? openAgentForLines : undefined}
                                agentRange={
                                  agentOpen && !agentHidden && matchesReference
                                    ? reference
                                    : undefined
                                }
                                tourRange={
                                  tourStop && selected.path === tourStop.file && !readOnlyView
                                    ? {
                                        start: tourStop.start,
                                        end: tourStop.end,
                                        side:
                                          selected.status === 'removed' ? 'original' : 'modified',
                                        visit: tourVisit,
                                      }
                                    : undefined
                                }
                                fontSize={settings?.diffFontSize}
                                wordWrap={settings?.diffWordWrap}
                                path={selected.path}
                                previousPath={selected.previousPath}
                                original={diff.data.original}
                                modified={diff.data.modified}
                                mode={effectiveMode}
                                initialScrollTop={initialScrollTop}
                                onScrollChange={(scrollTop) =>
                                  saveSession({ selectedPath: selected.path, scrollTop })
                                }
                                searchQuery={
                                  browsing ? (openMatch?.query ?? '') : fileSearch.trim()
                                }
                                searchMatch={
                                  browsing
                                    ? openMatchInFile
                                    : selected
                                      ? search.matches.get(selected.path)
                                      : undefined
                                }
                                threads={
                                  readOnlyView
                                    ? undefined
                                    : {
                                        items:
                                          reviewThreads.data?.filter(
                                            (thread) => thread.path === selected.path,
                                          ) ?? [],
                                        actions: {
                                          onReply: (threadId, body) =>
                                            threadActions.reply
                                              .mutateAsync({ threadId, body })
                                              .catch(() => unreachable),
                                          onSetResolved: (threadId, resolved) =>
                                            threadActions.setResolved
                                              .mutateAsync({ threadId, resolved })
                                              .catch(() => unreachable),
                                        },
                                      }
                                }
                                drafts={
                                  readOnlyView
                                    ? undefined
                                    : {
                                        items:
                                          currentDrafts?.filter(
                                            (draft) => draft.path === selected.path,
                                          ) ?? [],
                                        hunks: selected.hunks,
                                        author: reviewer
                                          ? { name: reviewer.login, avatarUrl: reviewer.avatarUrl }
                                          : { name: 'You' },
                                        composer:
                                          composer?.path === selected.path ? composer : undefined,
                                        onComposerChange: (next) => {
                                          if (next && agentOpen) setAgentOpen(false);
                                          changeComposer(next);
                                        },
                                        onSave: () => saveComposer(),
                                        saving:
                                          reviewDrafts.create.isPending ||
                                          reviewDrafts.update.isPending,
                                        saveFailed:
                                          reviewDrafts.create.isError ||
                                          reviewDrafts.update.isError,
                                        onDelete: (id) => reviewDrafts.remove.mutate(id),
                                        deletingId: reviewDrafts.remove.isPending
                                          ? reviewDrafts.remove.variables
                                          : undefined,
                                      }
                                }
                              />
                            ))
                          )}
                        </div>
                      </div>
                      {!readOnlyView && !tour.open && (
                        <footer className={styles.continueFooter}>
                          <div className={styles.resumeLabel}>
                            <Bookmark aria-hidden />
                            <div>
                              <strong>
                                {filesApproved === files.data?.files.length
                                  ? 'All files reviewed'
                                  : 'Your place is saved'}
                              </strong>
                              <span title={nextUnreviewed?.path ?? selected?.path}>
                                {nextUnreviewed
                                  ? `Up next · ${nextUnreviewed.path}`
                                  : selected?.path}
                              </span>
                            </div>
                          </div>
                          <div className={styles.continueActions}>
                            {agentPopup}
                            {finishAction}
                            <Button
                              size="sm"
                              variant="primary"
                              iconEnd={<ArrowRight aria-hidden />}
                              disabled={!nextUnreviewed}
                              onClick={continueReview}
                            >
                              Continue review
                            </Button>
                          </div>
                        </footer>
                      )}
                    </Panel>
                  ))}
              </TabPanel>
            </div>
          </div>
          {(!changesActive || readOnlyView || tour.open || tour.planning || nothingLeft) &&
            agentPopup}
        </>
      )}
    </Tabs>
  );
}
