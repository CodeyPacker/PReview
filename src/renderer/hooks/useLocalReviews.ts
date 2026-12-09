import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreatePullRequestInput,
  StartLocalReviewInput,
} from '../../shared/contracts/local-reviews.ts';

// The branches on this computer that can be reviewed. Read again each time the picker opens,
// and whenever a scan finds other repositories.
export function useLocalBranches(enabled: boolean, repositoryIds: readonly number[]) {
  return useQuery({
    queryKey: ['localBranches', repositoryIds],
    queryFn: () => window.preview.localReviews.listBranches(),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

function useLocalAction<V, R>(action: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pullRequests'] }),
        queryClient.invalidateQueries({ queryKey: ['agentTasks'] }),
        queryClient.invalidateQueries({ queryKey: ['agentActivity'] }),
        queryClient.invalidateQueries({ queryKey: ['reviewRounds'] }),
      ]),
  });
}

export const useStartLocalReview = () =>
  useLocalAction((input: StartLocalReviewInput) => window.preview.localReviews.start(input));
export const useRemoveLocalReview = () =>
  useLocalAction((pullRequestId: number) => window.preview.localReviews.remove(pullRequestId));
export const useEndLocalRound = () =>
  useLocalAction((round: { pullRequestId: number; headSha: string }) =>
    window.preview.localReviews.endRound(round.pullRequestId, round.headSha),
  );
export const useUndoAgentEdits = () =>
  useLocalAction((taskId: number) => window.preview.localReviews.undoEdits(taskId));
export const useCreatePullRequest = () =>
  useLocalAction((input: CreatePullRequestInput) =>
    window.preview.localReviews.createPullRequest(input),
  );
