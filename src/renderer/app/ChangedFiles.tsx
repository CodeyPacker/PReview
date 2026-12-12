import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronRight, FileDiff } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { splitSupportFiles, splitTourFiles } from '../lib/supportFiles.ts';
import { useActiveItemRect } from '../lib/useActiveItemRect.ts';
import { ActiveItemIndicator } from '../components/ActiveItemIndicator/ActiveItemIndicator.tsx';
import type {
  PullRequestCommit,
  PullRequestFile,
} from '../../shared/contracts/pull-request-files.ts';
import { DiffStat } from '../components/DiffStat/DiffStat.tsx';
import { FileTreeItem } from '../components/FileTreeItem/FileTreeItem.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Checkbox } from '../components/Checkbox/Checkbox.tsx';
import { ProgressBar } from '../components/ProgressBar/ProgressBar.tsx';
import { Panel } from '../components/Panel/Panel.tsx';
import { SearchField } from '../components/SearchField/SearchField.tsx';
import type { FileSearchMatch } from '../lib/fileSearch.ts';
import { FileFilterButton } from './FileFilterButton.tsx';
import { FileListSwitch } from './FileListSwitch.tsx';
import type { FileReviewFilter, FileReviewState } from '../lib/fileReview.ts';
import styles from './ChangedFiles.module.css';

const ALL_CHANGES = 'all';
// Longer lists render only the rows in view, so a large pull request stays quick to use.
export const VIRTUAL_AFTER = 300;
// A row's height before it's measured.
const ROW_ESTIMATE = 30;
// Matches the list's gap (--space-2).
const ROW_GAP = 2;

type Row =
  | { kind: 'file'; file: PullRequestFile }
  | { kind: 'group'; group: 'tour' | 'other' | 'support'; count: number };
export const SINCE_REVIEW = 'since-review';
export const UNCOMMITTED = 'uncommitted';

export interface ChangedFilesProps {
  focusRequest?: number;
  id?: string;
  className?: string;
  navigation?: ReactNode;
  // The pull request's commits, oldest first. The files of one can be shown on their own.
  commits?: readonly PullRequestCommit[];
  // Adds the choice of the changes since the last submitted review.
  hasLastReview?: boolean;
  // Adds the choice of a local review's uncommitted changes.
  hasUncommitted?: boolean;
  // Undefined shows all changes of the pull request. SINCE_REVIEW shows the changes since the
  // last submitted review.
  commitSha?: string;
  onCommitChange?: (sha: string | undefined) => void;
  files: readonly PullRequestFile[] | undefined;
  totalFiles: number | undefined;
  reviewStates: Readonly<Record<string, FileReviewState>>;
  onReviewedChange?: (path: string, reviewed: boolean) => void;
  reviewedFiles?: number;
  reviewTotal?: number;
  filter: FileReviewFilter;
  onFilterChange: (filter: FileReviewFilter) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchMatches: ReadonlyMap<string, FileSearchMatch>;
  searching: boolean;
  searchFailed: number;
  searchSkipped: number;
  loading: boolean;
  error: boolean;
  selectedPath: string | undefined;
  onSelect: (path: string) => void;
  // Adds the choice of listing the repository's files instead of the changed ones.
  onBrowseChange?: (browsing: boolean) => void;
  // Puts tests, stories and generated files in a group at the bottom, collapsed until opened.
  groupSupport?: boolean;
  // Files in tour stop order. Repeated paths appear only once.
  tourPaths?: readonly string[];
  supportOpen?: boolean;
  onSupportOpenChange?: (open: boolean) => void;
}

export function ChangedFiles({
  focusRequest = 0,
  id,
  className,
  navigation,
  commits,
  hasLastReview = false,
  hasUncommitted = false,
  commitSha,
  onCommitChange,
  files,
  totalFiles,
  reviewStates,
  onReviewedChange,
  reviewedFiles = 0,
  reviewTotal = 0,
  filter,
  onFilterChange,
  searchQuery,
  onSearchChange,
  searchMatches,
  searching,
  searchFailed,
  searchSkipped,
  loading,
  error,
  selectedPath,
  onSelect,
  onBrowseChange,
  tourPaths,
  groupSupport = false,
  supportOpen = false,
  onSupportOpenChange,
}: ChangedFilesProps) {
  const listRef = useRef<HTMLUListElement>(null);
  // In a long list, whether the selected row is rendered. The indicator is measured again
  // when it scrolls into view.
  const [selectedShown, setSelectedShown] = useState(true);
  const activeLayout = useMemo(
    () => ({
      filter,
      selectedPath,
      searchQuery,
      searchMatches,
      groupSupport,
      tourPaths,
      supportOpen,
      selectedShown,
      reviewStates,
    }),
    [
      filter,
      selectedPath,
      searchQuery,
      searchMatches,
      groupSupport,
      tourPaths,
      supportOpen,
      selectedShown,
      reviewStates,
    ],
  );
  const groups = tourPaths ? splitTourFiles(files ?? [], tourPaths) : undefined;
  const { code, support } = groups
    ? { code: groups.other, support: groups.support }
    : groupSupport
      ? splitSupportFiles(files ?? [])
      : { code: files ?? [], support: [] };
  const fileRows = (files: readonly PullRequestFile[]): Row[] =>
    files.map((file) => ({ kind: 'file', file }));
  const rows: Row[] = [
    ...(groups?.tour.length
      ? [
          { kind: 'group' as const, group: 'tour' as const, count: groups.tour.length },
          ...fileRows(groups.tour),
        ]
      : []),
    ...(groups && code.length
      ? [{ kind: 'group' as const, group: 'other' as const, count: code.length }]
      : []),
    ...fileRows(code),
    ...(support.length > 0
      ? [{ kind: 'group' as const, group: 'support' as const, count: support.length }]
      : []),
    ...(supportOpen ? fileRows(support) : []),
  ];
  const row = (row: Row) =>
    row.kind === 'group' ? (
      row.group === 'support' ? (
        <button
          type="button"
          className={styles.groupHeader}
          aria-expanded={supportOpen}
          onClick={() => onSupportOpenChange?.(!supportOpen)}
        >
          <ChevronRight aria-hidden className={styles.groupChevron} />
          <span>Tests, stories & generated</span>
          <span className={styles.groupCount}>{row.count}</span>
        </button>
      ) : (
        <h3 className={styles.sectionHeader}>
          <span>{row.group === 'tour' ? 'In the tour' : 'Other changed files'}</span>
          <span className={styles.groupCount}>{row.count}</span>
        </h3>
      )
    ) : (
      <FileTreeItem
        path={row.file.path}
        status={row.file.status}
        reviewState={reviewStates[row.file.path]}
        searchMatch={searchMatches.get(row.file.path)}
        additions={row.file.additions}
        deletions={row.file.deletions}
        selected={row.file.path === selectedPath}
        onClick={() => onSelect(row.file.path)}
        onReviewedChange={
          onReviewedChange ? (reviewed) => onReviewedChange(row.file.path, reviewed) : undefined
        }
      />
    );
  const rowKey = (row: Row) =>
    row.kind === 'group' ? `group:${row.group}` : `file:${row.file.path}`;
  const rowClass = (row: Row) => (row.kind === 'group' ? styles.group : undefined);
  useActiveItemRect(
    listRef,
    ':scope > li:has(> [data-current="true"]), :scope > li:has(> button[aria-current="true"])',
    activeLayout,
  );
  const previousRows = useRef(new Map<string, { top: number; left: number }>());
  useLayoutEffect(() => {
    const next = new Map<string, { top: number; left: number }>();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const element of listRef.current?.querySelectorAll<HTMLElement>(
      ':scope > li[data-row-key]',
    ) ?? []) {
      const key = element.dataset.rowKey!;
      const position = { top: element.offsetTop, left: element.offsetLeft };
      const previous = previousRows.current.get(key);
      next.set(key, position);
      if (
        !reduceMotion &&
        previous &&
        (previous.top !== position.top || previous.left !== position.left)
      ) {
        element.getAnimations().forEach((animation) => animation.cancel());
        element.animate(
          [
            {
              transform: `translate(${previous.left - position.left}px, ${previous.top - position.top}px)`,
            },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        );
      }
    }
    previousRows.current = next;
  });
  const [boundaryFocus, setBoundaryFocus] = useState<{ path: string; id: number }>();
  const boundaryTarget = boundaryFocus?.path;
  useEffect(() => {
    if (!boundaryTarget) return;
    const target = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-file-path]') ?? []),
    ].find((button) => button.dataset.filePath === boundaryTarget);
    if (target) {
      target.focus();
      setBoundaryFocus(undefined);
    }
  }, [boundaryTarget, selectedShown]);
  const completedFocus = useRef(0);
  useEffect(() => {
    if (!focusRequest || completedFocus.current === focusRequest) return;
    const target =
      listRef.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]') ??
      (!selectedPath
        ? listRef.current?.querySelector<HTMLButtonElement>('button[title]')
        : undefined);
    if (!target) return;
    completedFocus.current = focusRequest;
    target.focus();
  }, [focusRequest, selectedPath, selectedShown, files]);
  const additions = files?.reduce((sum, file) => sum + file.additions, 0) ?? 0;
  const deletions = files?.reduce((sum, file) => sum + file.deletions, 0) ?? 0;

  return (
    <Panel
      id={id}
      className={className}
      beforeHeader={navigation}
      title="Changed files"
      icon={<FileDiff aria-hidden />}
      count={totalFiles}
      padding="sm"
    >
      {onReviewedChange && reviewTotal > 0 && (
        <div className={styles.progress}>
          <ProgressBar
            size="sm"
            label="Review progress"
            value={reviewedFiles}
            max={reviewTotal}
            valueLabel={`${reviewedFiles} of ${reviewTotal} files`}
          />
          <Checkbox
            label="Hide reviewed"
            checked={filter === 'not-approved'}
            onCheckedChange={(checked) => onFilterChange(checked ? 'not-approved' : 'all')}
          />
        </div>
      )}
      {onBrowseChange && <FileListSwitch browsing={false} onBrowseChange={onBrowseChange} />}
      {commits && (commits.length > 0 || (hasUncommitted && hasLastReview)) && (
        <Select
          block
          size="sm"
          aria-label="Commit"
          value={commitSha ?? ALL_CHANGES}
          onValueChange={(value) => onCommitChange?.(value === ALL_CHANGES ? undefined : value)}
          options={[
            { value: ALL_CHANGES, label: 'All changes' },
            ...(hasLastReview ? [{ value: SINCE_REVIEW, label: 'Since last review' }] : []),
            ...(hasUncommitted ? [{ value: UNCOMMITTED, label: 'Uncommitted changes' }] : []),
            ...commits.map((commit) => ({
              value: commit.sha,
              label: `${commit.sha.slice(0, 7)} ${commit.subject}`,
            })),
          ]}
        />
      )}
      <div className={styles.search}>
        <div className={styles.searchRow}>
          <SearchField
            aria-label="Search files or text"
            placeholder="Search files or text…"
            value={searchQuery}
            onValueChange={onSearchChange}
          />
          <FileFilterButton value={filter} onValueChange={onFilterChange} />
        </div>
        {searching && (
          <p role="status" className={styles.searchStatus}>
            Searching file contents…
          </p>
        )}
        {searchFailed > 0 && (
          <p role="status" className={styles.searchStatus}>
            Some files could not be searched.
          </p>
        )}
        {searchSkipped > 0 && (
          <p className={styles.searchStatus}>
            Binary and large files are excluded from text search.
          </p>
        )}
      </div>
      {files && files.length > 0 && (
        <div className={styles.total}>
          <span>
            {files.length} {files.length === 1 ? 'file' : 'files'} changed
          </span>
          <DiffStat additions={additions} deletions={deletions} />
        </div>
      )}
      {loading && <p className={styles.message}>Loading files…</p>}
      {error && <p className={styles.message}>Could not load the files. Try again later.</p>}
      {files?.length === 0 && (
        <p className={styles.message}>
          {searching
            ? 'Searching…'
            : searchQuery.trim()
              ? 'No files match this search and filter.'
              : filter === 'all'
                ? 'There are no changed files.'
                : 'No files match this filter.'}
        </p>
      )}
      {files && files.length > 0 && (
        <ul
          ref={listRef}
          onKeyDown={(event) => {
            if (event.key !== 'Home' && event.key !== 'End') return;
            const fileRows = rows.filter((row) => row.kind === 'file');
            const row = event.key === 'Home' ? fileRows[0] : fileRows.at(-1);
            if (!row || row.kind !== 'file') return;
            event.preventDefault();
            setBoundaryFocus({ path: row.file.path, id: performance.now() });
          }}
          className={styles.list}
          data-selected-review-state={selectedPath ? reviewStates[selectedPath] : undefined}
        >
          <ActiveItemIndicator as="li" className={styles.indicator} />
          {rows.length > VIRTUAL_AFTER ? (
            <VirtualRows
              focusRequest={focusRequest}
              boundaryRequest={boundaryFocus?.id}
              listRef={listRef}
              rows={rows}
              selectedIndex={rows.findIndex(
                (item) =>
                  item.kind === 'file' && item.file.path === (boundaryTarget ?? selectedPath),
              )}
              onSelectedShownChange={setSelectedShown}
              rowKey={rowKey}
              rowClass={rowClass}
              renderRow={row}
            />
          ) : (
            rows.map((item) => (
              <li key={rowKey(item)} data-row-key={rowKey(item)} className={rowClass(item)}>
                {row(item)}
              </li>
            ))
          )}
        </ul>
      )}
    </Panel>
  );
}

// Margins count toward a row's size, so the group header's gap above it is kept.
function measureRow(element: Element): number {
  return element.getBoundingClientRect().height + parseFloat(getComputedStyle(element).marginTop);
}

// The rows in view of the list and a few either side. Empty rows above and below stand in for
// the rest, so rows stay in the list's flow and the indicator measures them as usual.
function VirtualRows({
  focusRequest,
  boundaryRequest,
  listRef,
  rows,
  selectedIndex,
  onSelectedShownChange,
  rowKey,
  rowClass,
  renderRow,
}: {
  focusRequest: number;
  boundaryRequest?: number;
  listRef: RefObject<HTMLUListElement | null>;
  rows: readonly Row[];
  selectedIndex: number;
  onSelectedShownChange: (shown: boolean) => void;
  rowKey: (row: Row) => string;
  rowClass: (row: Row) => string | undefined;
  renderRow: (row: Row) => ReactNode;
}) {
  // eslint-disable-next-line react-hooks/incompatible-library -- No React Compiler memoizes it.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => ROW_ESTIMATE,
    getItemKey: (index) => rowKey(rows[index]!),
    gap: ROW_GAP,
    overscan: 10,
    measureElement: measureRow,
  });
  const scrolledRequest = useRef(0);
  const scrolledBoundary = useRef(0);
  useEffect(() => {
    if (boundaryRequest) {
      if (scrolledBoundary.current === boundaryRequest) return;
      scrolledBoundary.current = boundaryRequest;
    } else {
      if (!focusRequest || scrolledRequest.current === focusRequest) return;
      scrolledRequest.current = focusRequest;
    }
    virtualizer.scrollToIndex(Math.max(0, selectedIndex), { align: 'auto' });
  }, [focusRequest, boundaryRequest, selectedIndex, virtualizer]);
  const items = virtualizer.getVirtualItems();
  const first = items[0];
  const last = items.at(-1);
  const selectedShown = items.some((item) => item.index === selectedIndex);
  useEffect(() => onSelectedShownChange(selectedShown), [selectedShown, onSelectedShownChange]);
  // Each spacer also takes a gap, so it is that much shorter.
  const above = (first?.start ?? 0) - ROW_GAP;
  const below = virtualizer.getTotalSize() - (last?.end ?? 0) - ROW_GAP;
  return (
    <>
      {above > 0 && <li aria-hidden style={{ height: above }} />}
      {items.map((item) => {
        const row = rows[item.index]!;
        return (
          <li
            key={item.key}
            ref={virtualizer.measureElement}
            data-index={item.index}
            className={rowClass(row)}
          >
            {renderRow(row)}
          </li>
        );
      })}
      {below > 0 && <li aria-hidden style={{ height: below }} />}
    </>
  );
}
