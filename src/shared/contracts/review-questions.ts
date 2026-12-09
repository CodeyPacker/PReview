import { z } from 'zod';
import { commitShaSchema } from './pull-request-files.ts';
import { diffSideSchema } from './review-drafts.ts';

const lineNumber = z.number().int().positive();
const question = z.string().trim().min(1).max(2000);
export const reviewAnswerSchema = z.object({ answer: z.string().min(1).max(8000) });

const lineQuestionSchema = z
  .strictObject({
    pullRequestId: z.number().int().positive(),
    headSha: commitShaSchema,
    mergeBase: commitShaSchema,
    path: z.string().min(1).max(4096),
    previousPath: z.string().min(1).max(4096).nullable(),
    side: diffSideSchema,
    first: lineNumber,
    last: lineNumber,
    question,
    history: z.array(reviewAnswerSchema.extend({ question })).max(4),
  })
  .refine(({ first, last }) => first <= last);

const generalQuestionSchema = z.strictObject({
  pullRequestId: z.number().int().positive(),
  headSha: commitShaSchema,
  mergeBase: commitShaSchema,
  path: z.string().min(1).max(4096).optional(),
  previousPath: z.string().min(1).max(4096).nullable().optional(),
  question,
  history: z.array(reviewAnswerSchema.extend({ question })).max(4),
});

export const askReviewQuestionSchema = z.union([lineQuestionSchema, generalQuestionSchema]);
export type AskReviewQuestion = z.infer<typeof askReviewQuestionSchema>;
export type ReviewLineReference = Omit<z.infer<typeof lineQuestionSchema>, 'question' | 'history'>;
export type ReviewQuestionContext = Omit<
  z.infer<typeof generalQuestionSchema>,
  'question' | 'history'
>;
