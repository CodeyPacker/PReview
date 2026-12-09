import { ArrowRight } from 'lucide-react';
import type { LocalReview } from '../../shared/contracts/local-reviews.ts';
import type { PullRequestCommit } from '../../shared/contracts/pull-request-files.ts';
import type { PullRequest } from '../../shared/contracts/pull-requests.ts';
import { StatusPill } from '../components/StatusPill/StatusPill.tsx';
import { plural } from '../lib/plural.ts';
import { relativeTime } from './relativeTime.ts';
import { localPlace } from './repositoryName.ts';
import styles from './ReviewSummary.module.css';

interface LocalReviewSummaryProps {
  pullRequest: PullRequest;
  local: LocalReview;
  repository: string;
  roundNumber?: number;
  commits?: PullRequestCommit[];
}

// The Summary tab of a branch that isn't a pull request yet.
export function LocalReviewSummary({
  pullRequest,
  local,
  repository,
  roundNumber,
  commits = [],
}: LocalReviewSummaryProps) {
  return (
    <article className={styles.summary}>
      <header className={styles.header}>
        <div className={styles.context}>
          <StatusPill status="local" />
          <span>{repository}</span>
          {roundNumber !== undefined && <span>· Round {roundNumber}</span>}
        </div>
        <h1 className={styles.title}>{pullRequest.title}</h1>
        <div className={styles.metadata}>
          <time dateTime={pullRequest.updatedAt}>
            Changed {relativeTime(pullRequest.updatedAt)}
          </time>
          <span className={styles.branches}>
            <span>{pullRequest.headBranch}</span>
            <ArrowRight aria-label="into" />
            <span>{pullRequest.baseBranch}</span>
          </span>
          <span>{localPlace(local)}</span>
        </div>
      </header>
      <div className={styles.description}>
        <p className={styles.muted}>{plural(local.uncommittedFiles, 'uncommitted file')}</p>
      </div>
      <section className={styles.activity} aria-labelledby="local-commits">
        <div className={styles.activityHeader}>
          <h2 id="local-commits">{plural(commits.length, 'commit')}</h2>
        </div>
        {commits.length > 0 && (
          <ol className={styles.localCommits}>
            {commits.map((commit) => (
              <li key={commit.sha}>
                <span>{commit.subject}</span>
                <code>{commit.sha.slice(0, 7)}</code>
              </li>
            ))}
          </ol>
        )}
      </section>
    </article>
  );
}
