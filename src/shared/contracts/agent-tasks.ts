import { z } from 'zod';

// The agent's closing report. Items are named by the ids the task gives them, C1 for line
// comments and F1 for findings.
export const agentReportSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      outcome: z.enum(['fixed', 'not_fixed', 'needs_input', 'rejected']),
      // What was done, or why not.
      note: z.string(),
    }),
  ),
  tests: z.array(
    z.object({
      command: z.string(),
      passed: z.boolean(),
      summary: z.string(),
    }),
  ),
  summary: z.string(),
});
export type AgentReport = z.infer<typeof agentReportSchema>;

// One question an agent asks, with the choices it offers. The user may also answer in words.
export const agentQuestionItemSchema = z.object({
  question: z.string(),
  // A short label for the question, when the agent gives one.
  header: z.string().nullable(),
  options: z.array(z.object({ label: z.string(), description: z.string().nullable() })),
  multiSelect: z.boolean(),
});
export type AgentQuestionItem = z.infer<typeof agentQuestionItemSchema>;

export const agentQuestionSchema = z.object({
  id: z.number().int(),
  questions: z.array(agentQuestionItemSchema),
  createdAt: z.string(),
});
export type AgentQuestion = z.infer<typeof agentQuestionSchema>;

// One CI check on a commit, as the provider reports it.
export const agentCheckSchema = z.object({
  name: z.string(),
  // Branch protection requires it before merging.
  required: z.boolean(),
  state: z.enum(['pending', 'passed', 'failed', 'skipped']),
  url: z.string().nullable(),
});
export type AgentCheck = z.infer<typeof agentCheckSchema>;

// waiting: the agent asked the user a question and is waiting for the answer.
export const agentTaskStatusSchema = z.enum([
  'queued',
  'running',
  'waiting',
  'stopped',
  'failed',
  'completed',
]);
export type AgentTaskStatus = z.infer<typeof agentTaskStatusSchema>;

export const agentTaskSchema = z.object({
  id: z.number().int(),
  pullRequestId: z.number().int(),
  status: agentTaskStatusSchema,
  attempts: z.number().int(),
  // Why the last run failed. Safe to show.
  error: z.string().nullable(),
  // Its place in the queue, when the status is queued.
  queue: z.object({ position: z.number().int(), total: z.number().int() }).nullable(),
  report: agentReportSchema.nullable(),
  costUsd: z.number().nullable(),
  // The unanswered question, when the status is waiting.
  question: agentQuestionSchema.nullable(),
  // What happened to a completed run's changes. waiting: they need your go-ahead to push.
  // error says why a blocked push failed.
  push: z
    .object({
      status: z.enum(['waiting', 'pushed', 'blocked', 'no_changes']),
      sha: z.string().nullable(),
      error: z.string().nullable(),
    })
    .nullable(),
  // CI on the pushed commit.
  ci: z
    .object({
      status: z.enum(['pending', 'passed', 'failed']),
      checks: z.array(agentCheckSchema),
    })
    .nullable(),
  // What the agent changed in the user's own folder, for a local review. Null until it ends.
  edits: z.object({ files: z.number().int(), undone: z.boolean() }).nullable().optional(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type AgentTask = z.infer<typeof agentTaskSchema>;

export const agentEventKindSchema = z.enum([
  'status',
  'message',
  'tool',
  'file',
  'test',
  'error',
  'question',
  'answer',
]);
export type AgentEventKind = z.infer<typeof agentEventKindSchema>;

export const agentEventSchema = z.object({
  id: z.number().int(),
  kind: agentEventKindSchema,
  summary: z.string(),
  // The technical log behind the summary, such as a command's output.
  detail: z.string().nullable(),
  createdAt: z.string(),
});
export type AgentEvent = z.infer<typeof agentEventSchema>;

// A file the agent changed and hasn't pushed, as a unified diff against the reviewed commit.
export const agentChangeSchema = z.object({
  path: z.string(),
  status: z.enum(['added', 'modified', 'deleted']),
  // Null for a binary file. Cut short when very long.
  patch: z.string().nullable(),
});
export type AgentChange = z.infer<typeof agentChangeSchema>;

export const agentTaskIdInputSchema = z.object({ taskId: z.number().int() });

export const moveAgentTaskInputSchema = z.object({
  taskId: z.number().int(),
  direction: z.enum(['up', 'down']),
});
export type MoveAgentTaskInput = z.infer<typeof moveAgentTaskInputSchema>;

export const answerAgentQuestionInputSchema = z.object({
  questionId: z.number().int(),
  // Answers keyed by the question's text.
  answers: z.record(z.string(), z.string().trim().min(1).max(10_000)),
});
export type AnswerAgentQuestionInput = z.infer<typeof answerAgentQuestionInputSchema>;
