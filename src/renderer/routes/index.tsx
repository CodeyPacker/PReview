import { createFileRoute, redirect } from '@tanstack/react-router';

// Inbox is the default landing page. Settings can choose Overview or the last review.
export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const settings = await window.preview.settings.getAll().catch(() => null);
    if (settings?.startupScreen === 'inbox') throw redirect({ to: '/inbox' });
    if (settings?.startupScreen === 'dashboard') throw redirect({ to: '/dashboard' });
    if (settings?.startupScreen !== 'last-review') throw redirect({ to: '/inbox' });
    const pullRequestId = await window.preview.reviewSessions.getActive().catch(() => null);
    if (pullRequestId !== null) {
      throw redirect({
        to: '/review/$pullRequestId',
        params: { pullRequestId: String(pullRequestId) },
      });
    }
    throw redirect({ to: '/inbox' });
  },
});
