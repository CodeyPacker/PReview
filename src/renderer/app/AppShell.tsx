import { Outlet, useLocation } from '@tanstack/react-router';
import { LayoutDashboard, Inbox, Plug, Settings, Smile, Trophy } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type SetStateAction } from 'react';
import wordmark from '../assets/wordmark-light.png';
import { usePullRequests } from '../hooks/usePullRequests.ts';
import { SidebarContext } from './SidebarContext.ts';
import { NavItem } from '../components/NavItem/NavItem.tsx';
import { GlobalSearch } from './GlobalSearch.tsx';
import { cx } from '../lib/cx.ts';
import { isMac } from '../lib/platform.ts';
import styles from './AppShell.module.css';
import { GitHubPrompt } from './GitHubPrompt.tsx';
import { NotificationsButton } from './NotificationsButton.tsx';

export function AppShell() {
  const { data: pullRequestState } = usePullRequests();
  // Pull requests whose review hasn't been opened yet.
  const unopened = pullRequestState?.pullRequests.filter((pull) => !pull.opened).length;
  const [layout, setLayout] = useState<{ filesCollapsed: boolean; beforeZen: boolean | null }>({
    filesCollapsed: true,
    beforeZen: null,
  });
  const { filesCollapsed } = layout;
  const zen = layout.beforeZen !== null;
  const setFilesCollapsed = useCallback((next: SetStateAction<boolean>) => {
    setLayout((state) => ({
      filesCollapsed: typeof next === 'function' ? next(state.filesCollapsed) : next,
      beforeZen: null,
    }));
  }, []);
  const toggleZen = useCallback(() => {
    setLayout((state) =>
      state.beforeZen !== null
        ? { filesCollapsed: state.beforeZen, beforeZen: null }
        : { filesCollapsed: true, beforeZen: state.filesCollapsed },
    );
  }, []);
  const sidebar = useMemo(
    () => ({ filesCollapsed, setFilesCollapsed, zen, toggleZen }),
    [filesCollapsed, setFilesCollapsed, zen, toggleZen],
  );
  const isReview = useLocation({ select: (location) => location.pathname.startsWith('/review/') });
  // No desktop notifications in Zen Mode.
  const quiet = zen && isReview;
  useEffect(() => {
    void window.preview.notifications.setQuiet(quiet);
  }, [quiet]);
  return (
    <SidebarContext value={sidebar}>
      <div
        className={cx(
          styles.shell,
          isMac && styles.mac,
          zen && styles.zen,
          isReview && styles.review,
        )}
      >
        <div className={styles.sidebarSlot} inert={zen} aria-hidden={zen || undefined}>
          <aside id="main-sidebar" className={styles.sidebar}>
            <div className={styles.brand}>
              <img src={wordmark} alt="PReview" />
            </div>
            <nav aria-label="Main" className={styles.nav}>
              <NavItem
                to="/inbox"
                icon={<Inbox />}
                label="Inbox"
                count={unopened}
                countTone="warning"
              />
              <NavItem to="/dashboard" icon={<LayoutDashboard />} label="Overview" />
              <NavItem to="/characters" icon={<Smile />} label="Characters" />
              <NavItem to="/achievements" icon={<Trophy />} label="Achievements" />
              <NavItem to="/integrations" icon={<Plug />} label="Integrations" />
              <NavItem to="/settings" icon={<Settings />} label="Settings" />
            </nav>
            <div className={styles.footer}>
              <NotificationsButton />
            </div>
          </aside>
        </div>

        <div className={styles.main}>
          <main className={styles.content}>
            <Outlet />
          </main>
        </div>
        <GitHubPrompt />
        <GlobalSearch />
      </div>
    </SidebarContext>
  );
}
