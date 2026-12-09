import { ArrowRight, ExternalLink, GitCommitHorizontal, GitPullRequest } from 'lucide-react';
import type { PullRequestCommit } from '../../shared/contracts/pull-request-files.ts';
import type { PullRequest } from '../../shared/contracts/pull-requests.ts';
import { Avatar } from '../components/Avatar/Avatar.tsx';
import { Button } from '../components/Button/Button.tsx';
import { Markdown } from '../components/Markdown/Markdown.tsx';
import { StatusPill } from '../components/StatusPill/StatusPill.tsx';
import { usePullRequestDescription } from '../hooks/usePullRequestFiles.ts';
import { relativeTime } from './relativeTime.ts';
import styles from './ReviewSummary.module.css';

interface ReviewSummaryProps {
  active: boolean;
  pullRequest: PullRequest;
  repository: string;
  roundNumber?: number;
  commits?: PullRequestCommit[];
}

export function ReviewSummary({
  active,
  pullRequest,
  repository,
  roundNumber,
  commits,
}: ReviewSummaryProps) {
  const { author, createdAt, draft, number, title, url, headBranch, baseBranch } = pullRequest;
  const description = usePullRequestDescription(pullRequest.id, pullRequest.updatedAt, active);

  return (
    <article className={styles.summary}>
      <header className={styles.header}>
        <div className={styles.context}>
          <StatusPill status={draft ? 'draft' : 'open'} />
          <span>
            {repository} #{number}
          </span>
          {roundNumber !== undefined && <span>· Round {roundNumber}</span>}
        </div>
        <h1 className={styles.title}>{title}</h1>
        <div className={styles.metadata}>
          <span className={styles.author}>
            {author && (
              <span aria-hidden="true">
                <Avatar size="xs" name={author.login} src={author.avatarUrl} />
              </span>
            )}
            {author?.login ?? 'Unknown author'}
          </span>
          <time dateTime={createdAt}>Opened {relativeTime(createdAt)}</time>
          <span className={styles.branches}>
            <span>{headBranch}</span>
            <ArrowRight aria-label="into" />
            <span>{baseBranch}</span>
          </span>
        </div>
      </header>

      <div className={styles.description}>
        {description.isError ? (
          <div className={styles.loadError}>
            <p role="alert">Could not load the description.</p>
            <Button size="sm" variant="plain" onClick={() => void description.refetch()}>
              Try again
            </Button>
          </div>
        ) : description.data === undefined ? (
          <p className={styles.muted} role="status">
            Loading description…
          </p>
        ) : description.data.trim() === '' ? (
          <p className={styles.muted}>No description.</p>
        ) : (
          <Markdown>{description.data}</Markdown>
        )}
      </div>

      <section className={styles.activity} aria-labelledby="pr-activity">
        <div className={styles.activityHeader}>
          <h2 id="pr-activity">Activity</h2>
          <a className={styles.github} href={url} target="_blank" rel="noreferrer">
            View on GitHub
            <ExternalLink aria-hidden />
          </a>
        </div>
        {commits && commits.length > 0 && (
          <details className={styles.commits}>
            <summary>
              <GitCommitHorizontal aria-hidden />
              {commits.length} {commits.length === 1 ? 'commit' : 'commits'}
            </summary>
            <ol>
              {commits.map((commit) => (
                <li key={commit.sha}>
                  <span>{commit.subject}</span>
                  <code>{commit.sha.slice(0, 7)}</code>
                </li>
              ))}
            </ol>
          </details>
        )}
        <div className={styles.opened}>
          <GitPullRequest aria-hidden />
          <span>{author ? `${author.login} opened this pull request` : 'Pull request opened'}</span>
          <time dateTime={createdAt}>{relativeTime(createdAt)}</time>
        </div>
      </section>
    </article>
  );
}
