// FileTreeItem: One row of the changed-file tree.
import { FileMinus, FilePen, FilePlus, FileSymlink, Flag, type LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import type { PullRequestFile } from '../../../shared/contracts/pull-request-files.ts';
import { cx } from '../../lib/cx.ts';
import type { FileSearchMatch } from '../../lib/fileSearch.ts';
import type { FileReviewState } from '../../lib/fileReview.ts';
import { Checkbox } from '../Checkbox/Checkbox.tsx';
import { DiffStat } from '../DiffStat/DiffStat.tsx';
import styles from './FileTreeItem.module.css';

export type FileStatus = PullRequestFile['status'];

const statusIcons: Record<FileStatus, { icon: LucideIcon; label: string; className: string }> = {
  added: { icon: FilePlus, label: 'Added', className: styles.added ?? '' },
  removed: { icon: FileMinus, label: 'Removed', className: styles.removed ?? '' },
  modified: { icon: FilePen, label: 'Modified', className: styles.modified ?? '' },
  changed: { icon: FilePen, label: 'Modified', className: styles.modified ?? '' },
  renamed: { icon: FileSymlink, label: 'Renamed', className: styles.renamed ?? '' },
  copied: { icon: FileSymlink, label: 'Copied', className: styles.renamed ?? '' },
};

export interface FileTreeItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  // The file's full path. The folder part is dimmed and the file name stands out.
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  selected?: boolean;
  reviewState?: FileReviewState;
  searchMatch?: FileSearchMatch;
  onReviewedChange?: (reviewed: boolean) => void;
}

export function FileTreeItem({
  path,
  status,
  additions,
  deletions,
  selected,
  reviewState,
  searchMatch,
  onReviewedChange,
  className,
  ...rest
}: FileTreeItemProps) {
  const slash = path.lastIndexOf('/');
  const folder = slash === -1 ? '' : path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  const { icon: Icon, label, className: statusClass } = statusIcons[status];
  const item = (
    <button
      {...rest}
      type="button"
      title={path}
      data-file-path={path}
      aria-current={selected || undefined}
      data-review-state={reviewState}
      aria-description={
        reviewState === 'approved'
          ? 'Reviewed'
          : reviewState === 'flagged'
            ? 'Flagged'
            : onReviewedChange
              ? 'Unread'
              : undefined
      }
      className={cx(styles.item, className)}
    >
      {!onReviewedChange && (
        <Icon className={cx(styles.icon, statusClass)} aria-label={label} role="img" />
      )}
      {onReviewedChange && reviewState === 'flagged' && (
        <Flag className={styles.flag} aria-label="Flagged" role="img" />
      )}
      <span className={styles.path}>
        <span className={styles.pathText}>
          {folder && <span className={styles.folder}>{folder}</span>}
          <span className={styles.name}>{name}</span>
        </span>
        {searchMatch && (
          <span className={styles.snippet} title={searchMatch.preview}>
            {searchMatch.side === 'original' ? 'Before' : 'After'} {searchMatch.line}:{' '}
            {searchMatch.preview}
          </span>
        )}
      </span>
      <DiffStat additions={additions} deletions={deletions} />
    </button>
  );
  if (!onReviewedChange) return item;
  return (
    <div
      className={styles.row}
      data-file-row
      data-file-path={path}
      data-current={selected || undefined}
      data-review-state={reviewState}
    >
      <Checkbox
        className={styles.reviewToggle}
        aria-label={`Reviewed: ${path}`}
        checked={reviewState === 'approved'}
        onCheckedChange={onReviewedChange}
      />
      {item}
    </div>
  );
}
