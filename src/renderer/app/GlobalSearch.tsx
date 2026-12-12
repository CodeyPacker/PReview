import { Dialog } from '@base-ui/react/dialog';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { SearchField } from '../components/SearchField/SearchField.tsx';
import { usePullRequests } from '../hooks/usePullRequests.ts';
import { useRepositories } from '../hooks/useRepositories.ts';
import { pullRequestLabel, repositoryName } from './repositoryName.ts';
import styles from './GlobalSearch.module.css';

export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { data: pulls } = usePullRequests();
  const { data: repositories } = useRepositories();
  const names = new Map(
    repositories?.repositories.map((repository) => [repository.id, repositoryName(repository)]),
  );
  const term = query.trim().toLowerCase();
  const matches =
    pulls?.pullRequests
      .filter((pull) =>
        `${pull.title} ${pullRequestLabel(pull, names.get(pull.repositoryId))} ${pull.headBranch}`
          .toLowerCase()
          .includes(term),
      )
      .slice(0, 20) ?? [];

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return;
      // Ctrl+K moves up in the focused file tree. Cmd+K still opens global search.
      if (
        event.ctrlKey &&
        !event.metaKey &&
        event.target instanceof Element &&
        event.target.closest('#review-files') &&
        event.target.closest('[role="treeitem"], [data-file-row], button[title]')
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <Dialog.Title className={styles.title}>Search pull requests</Dialog.Title>
          <SearchField
            autoFocus
            placeholder="Search by title, repository, branch, or number…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                document.getElementById('global-search-results')?.querySelector('a')?.focus();
              }
            }}
          />
          <ul id="global-search-results" className={styles.results}>
            {matches.map((pull) => (
              <li key={pull.id}>
                <Link
                  to="/review/$pullRequestId"
                  params={{ pullRequestId: String(pull.id) }}
                  className={styles.result}
                  onClick={() => setOpen(false)}
                >
                  <span>{pull.title}</span>
                  <span className={styles.meta}>
                    {pullRequestLabel(pull, names.get(pull.repositoryId))}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {matches.length === 0 && (
            <p className={styles.meta}>
              {pulls ? 'No matching pull requests.' : 'Loading pull requests…'}
            </p>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
