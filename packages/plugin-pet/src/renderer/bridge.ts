import type { RendererTodoListApi } from '@ai-todo/app-ui';
import type {
  PetAnimationInput,
  RendererIpcResult,
  UserQuestionAnswerItem,
} from '@ai-todo/contracts';

async function unwrap(result: RendererIpcResult): Promise<void> {
  if (!result.ok) throw new Error(result.message);
}

function api(): RendererTodoListApi {
  return window.todoList;
}

export async function petDrag(active: boolean): Promise<void> {
  await unwrap(await api().pet.drag(active));
}

export async function petAnimation(input: PetAnimationInput): Promise<void> {
  await unwrap(await api().pet.animation(input));
}

export async function answerApproval(
  reqId: string,
  decision: 'allow-once' | 'reject',
): Promise<void> {
  await unwrap(await api().aiUserApproval.answer(reqId, decision));
}

export async function answerQuestion(
  reqId: string,
  answers: UserQuestionAnswerItem[],
): Promise<void> {
  await unwrap(await api().aiUserQuestion.answer(reqId, answers));
}
