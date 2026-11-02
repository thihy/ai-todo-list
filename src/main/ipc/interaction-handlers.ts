import { register, okResult, failResult } from './router';
import { answerUserQuestion, answerUserApproval } from '../ai/interactions';

/** Pet conversations can ask questions before the main AI runtime has booted. */
export function registerInteractionHandlers(): void {
  register('ai.userQuestion.answer', (_event, req) => {
    if (typeof req?.reqId !== 'string' || !req.reqId) return failResult('bad_request', 'reqId required');
    if (!Array.isArray(req.answers) || !req.answers.length) return failResult('bad_request', 'answers must be a non-empty array');
    for (const answer of req.answers) {
      if (typeof answer?.id !== 'string' || !answer.id) return failResult('bad_request', 'every answer needs an id');
      if (!Array.isArray(answer.selected)) return failResult('bad_request', 'answer.selected must be an array of labels');
    }
    answerUserQuestion(req.reqId, req.answers);
    return okResult({ ok: true });
  });
  register('ai.userApproval.answer', (_event, req) => {
    if (typeof req?.reqId !== 'string' || !req.reqId) return failResult('bad_request', 'reqId required');
    if (req.decision !== 'allow-once' && req.decision !== 'reject') return failResult('bad_request', "decision must be 'allow-once' or 'reject'");
    answerUserApproval(req.reqId, req.decision);
    return okResult({ ok: true });
  });
}
