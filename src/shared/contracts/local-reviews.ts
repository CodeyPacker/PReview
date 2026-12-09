import { z } from 'zod';
import { commitShaSchema } from './pull-request-files.ts';

// What only a local review has: a branch on this computer, reviewed before it is a pull request.
export const localReviewSchema = z.object({
  // The folder the branch is checked out in, with the home folder as ~. Null when it isn't
  // checked out, so it has no uncommitted files.
  folder: z.string().nullable(),
  // The branch's last commit. The review's head also has the uncommitted files.
  branchSha: commitShaSchema,
  // The commit the branch left its base at.
  mergeBase: commitShaSchema,
  commits: z.number().int(),
  uncommittedFiles: z.number().int(),
  // The branch was deleted. The review keeps the last version it saw.
  missing: z.boolean(),
});
export type LocalReview = z.infer<typeof localReviewSchema>;

// A branch on this computer with changes that aren't in a pull request.
export const localBranchSchema = z.object({
  repositoryId: z.number().int(),
  branch: z.string(),
  // The branch it is compared with unless the reviewer picks another.
  baseBranch: z.string(),
  commits: z.number().int(),
  uncommittedFiles: z.number().int(),
  changedAt: z.string(),
});
export type LocalBranch = z.infer<typeof localBranchSchema>;

export const localBranchesSchema = z.object({
  // Newest change first.
  branches: z.array(localBranchSchema),
  // The branches of each repository that others can be compared with.
  bases: z.array(z.object({ repositoryId: z.number().int(), names: z.array(z.string()) })),
});
export type LocalBranches = z.infer<typeof localBranchesSchema>;

export const startLocalReviewInputSchema = z.object({
  repositoryId: z.number().int(),
  branch: z.string().min(1),
  baseBranch: z.string().min(1),
});
export type StartLocalReviewInput = z.infer<typeof startLocalReviewInputSchema>;

const rejected = z.object({ status: z.literal('rejected'), message: z.string() });

// rejected: the message says why and is safe to show.
export const startLocalReviewResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('started'), pullRequestId: z.number().int() }),
  rejected,
]);
export type StartLocalReviewResult = z.infer<typeof startLocalReviewResultSchema>;

export const removeLocalReviewResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('removed') }),
  rejected,
]);
export type RemoveLocalReviewResult = z.infer<typeof removeLocalReviewResultSchema>;

export const undoAgentEditsResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('undone') }),
  rejected,
]);
export type UndoAgentEditsResult = z.infer<typeof undoAgentEditsResultSchema>;

export const createPullRequestInputSchema = z.object({
  pullRequestId: z.number().int(),
  // The version the reviewer looked at. Nothing is committed when the files changed since.
  headSha: commitShaSchema,
  title: z.string().trim().min(1).max(256),
  description: z.string().max(65_536),
  // For the uncommitted files. Not used when there are none.
  commitMessage: z.string().max(10_000),
  // Moves the work to a new branch first, for work done on the base branch itself.
  newBranch: z.string().trim().min(1).max(200).optional(),
  draft: z.boolean(),
});
export type CreatePullRequestInput = z.infer<typeof createPullRequestInputSchema>;

export const createPullRequestResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('created'), number: z.number().int() }),
  rejected,
]);
export type CreatePullRequestResult = z.infer<typeof createPullRequestResultSchema>;
