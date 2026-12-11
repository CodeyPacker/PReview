import { z } from 'zod';

export const themeSchema = z.enum(['system', 'light', 'dark']);

export const accentSchema = z.enum(['purple', 'blue', 'teal', 'amber', 'coral', 'pink']);
export type Accent = z.infer<typeof accentSchema>;

export const densitySchema = z.enum(['compact', 'default', 'comfortable']);
export type Density = z.infer<typeof densitySchema>;

export const fontSizeSchema = z.enum(['small', 'default', 'large']);
export type FontSize = z.infer<typeof fontSizeSchema>;

export const reviewLeaderSchema = z.enum([
  'Control',
  'Alt',
  'Meta',
  'Control+Shift',
  'Alt+Shift',
  'Meta+Shift',
]);
export type ReviewLeader = z.infer<typeof reviewLeaderSchema>;

// Copy, paste, cut, quit, close, hide, minimize and reload keep their usual keys, because the
// shortcuts would block them or the app menu would act first.
export const RESERVED_REVIEW_KEYS = ['c', 'v', 'x', 'q', 'w', 'h', 'm', 'r'];

const reviewKeySchema = z
  .string()
  .regex(/^[a-z]$/)
  .refine((key) => !RESERVED_REVIEW_KEYS.includes(key));

// The letter pressed with the leader for each review action. No two actions share one.
export const reviewKeysSchema = z
  .strictObject({
    approve: reviewKeySchema,
    flag: reviewKeySchema,
    comment: reviewKeySchema,
    tree: reviewKeySchema,
    next: reviewKeySchema,
    previous: reviewKeySchema,
    zen: reviewKeySchema,
  })
  .refine((keys) => new Set(Object.values(keys)).size === Object.keys(keys).length);
export type ReviewKeys = z.infer<typeof reviewKeysSchema>;
export type ReviewAction = keyof ReviewKeys;

// Passed to Claude Code as model aliases, so they stay current. 'default' uses Claude Code's own.
export const agentModelSchema = z.enum(['default', 'fable', 'opus', 'sonnet', 'haiku']);
export type AgentModel = z.infer<typeof agentModelSchema>;

// 'last-review' opens the review on show when the app closed, or the Inbox without one.
export const startupScreenSchema = z.enum(['last-review', 'dashboard', 'inbox']);
export type StartupScreen = z.infer<typeof startupScreenSchema>;

export const settingsSchema = z.strictObject({
  startupScreen: startupScreenSchema,
  // Locally hidden PRs stay dismissed until the user restores them.
  dismissedPullRequestUrls: z.array(z.url()),
  launchAtLogin: z.boolean(),
  autoCheckUpdates: z.boolean(),
  // Closing the window hides it and agents keep running. When false, closing quits.
  keepRunningOnClose: z.boolean(),
  theme: themeSchema,
  accent: accentSchema,
  density: densitySchema,
  fontSize: fontSizeSchema,
  diffFontSize: fontSizeSchema,
  diffWordWrap: z.boolean(),
  reviewLeader: reviewLeaderSchema,
  reviewKeys: reviewKeysSchema,
  // Set when the user closes the first-launch GitHub prompt without connecting.
  githubPromptDismissed: z.boolean(),
  // The WSL distribution agents run in on Windows.
  wslDistro: z.string().trim().min(1).max(100),
  // Agents that may run at once.
  agentLimit: z.number().int().min(1).max(5),
  agentModel: agentModelSchema,
  // The changed files list puts tests, stories and generated files in a collapsed group.
  groupSupportFiles: z.boolean(),
  // Desktop notifications for each kind of event. They still go to the in-app list when off.
  notifyPullRequests: z.boolean(),
  notifyAgents: z.boolean(),
  notifyAchievements: z.boolean(),
});
export type Settings = z.infer<typeof settingsSchema>;

export const settingsPatchSchema = settingsSchema.partial();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const defaultSettings: Settings = {
  startupScreen: 'inbox',
  dismissedPullRequestUrls: [],
  launchAtLogin: false,
  autoCheckUpdates: true,
  keepRunningOnClose: true,
  theme: 'system',
  accent: 'purple',
  density: 'default',
  fontSize: 'default',
  diffFontSize: 'default',
  diffWordWrap: false,
  reviewLeader: 'Control',
  reviewKeys: {
    approve: 'a',
    flag: 'f',
    comment: 'i',
    tree: 't',
    next: 'n',
    previous: 'p',
    zen: 'z',
  },
  githubPromptDismissed: false,
  wslDistro: 'Ubuntu',
  agentLimit: 2,
  agentModel: 'default',
  groupSupportFiles: true,
  notifyPullRequests: true,
  notifyAgents: true,
  notifyAchievements: true,
};

export const clearPackageCacheResultSchema = z.object({ status: z.enum(['cleared', 'busy']) });
export type ClearPackageCacheResult = z.infer<typeof clearPackageCacheResultSchema>;
