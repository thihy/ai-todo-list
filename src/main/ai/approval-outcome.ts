/** Keep transport/timeout failures distinct from an explicit user decision. */
export function approvalFailureMessage(outcome: 'rejected' | 'cancelled' | 'unavailable'): string {
  const reason = {
    rejected: '本次操作被拒绝',
    cancelled: '本次授权请求已取消，操作未获允许',
    unavailable: '本次授权未取得结果（可能超时或界面不可用），不能认定用户点击了拒绝',
  }[outcome];
  return `APPROVAL_${outcome.toUpperCase()}: ${reason}。停止该写入意图；不要缩小载荷、换工具或另开授权请求继续试探。只读核验后报告未完成项，等待用户新指令或权限状态改变。`;
}
