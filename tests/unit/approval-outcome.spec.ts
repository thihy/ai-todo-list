import { expect, it } from 'vitest';
import { approvalFailureMessage } from '../../packages/desktop/app/main/ai/approval-outcome';

it('preserves unavailable/cancelled versus explicit rejection and tells the loop to stop', () => {
  expect(approvalFailureMessage('unavailable')).toContain('不能认定用户点击了拒绝');
  expect(approvalFailureMessage('cancelled')).toContain('APPROVAL_CANCELLED');
  expect(approvalFailureMessage('rejected')).toContain('APPROVAL_REJECTED');
  for (const outcome of ['rejected', 'cancelled', 'unavailable'] as const) {
    expect(approvalFailureMessage(outcome)).toContain('停止该写入意图');
    expect(approvalFailureMessage(outcome)).toContain('不要缩小载荷、换工具');
  }
});
