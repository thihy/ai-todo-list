import type { IpcChannelName, IpcRequest, IpcResponse, IpcResult } from '../../shared/ipc-schema';
/** Adapt the original pet presenter to the application's allowlisted preload. */
export async function invoke<C extends IpcChannelName>(channel: C, payload: IpcRequest<C>): Promise<IpcResponse<C> extends IpcResult<infer T> ? T : never> {
  let result: IpcResult<unknown>;
  if (channel === 'pet.desktop.drag') result = await window.todoList.pet.drag((payload as { active: boolean }).active);
  else if (channel === 'pet.desktop.animation') result = await window.todoList.pet.animation(payload as IpcRequest<'pet.desktop.animation'>);
  else if (channel === 'ai.userApproval.answer') { const p = payload as IpcRequest<'ai.userApproval.answer'>; result = await window.todoList.aiUserApproval.answer(p.reqId, p.decision); }
  else if (channel === 'ai.userQuestion.answer') { const p = payload as IpcRequest<'ai.userQuestion.answer'>; result = await window.todoList.aiUserQuestion.answer(p.reqId, p.answers); }
  else throw new Error(`Unsupported pet interaction: ${channel}`);
  if (!result.ok) throw new Error(result.message);
  return result.data as IpcResponse<C> extends IpcResult<infer T> ? T : never;
}
