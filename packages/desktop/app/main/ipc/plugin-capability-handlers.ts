import type { PluginCapabilityRuntimeService } from '@ai-todo/contracts';
import { failResult, okResult, register } from './router';

export function registerPluginCapabilityHandlers(
  capabilities: PluginCapabilityRuntimeService,
): void {
  register('plugin.capabilities', async (_event, request) => {
    const action = request?.action ?? 'status';
    try {
      if (action === 'status') {
        return okResult({ statuses: capabilities.statuses(request?.pluginId) });
      }
      const pluginId = request?.pluginId;
      const capabilityId = request?.capabilityId;
      if (typeof pluginId !== 'string' || typeof capabilityId !== 'string') {
        return failResult('invalid_capability', '需要 pluginId 和 capabilityId');
      }
      if (action === 'authorize') {
        const updated = await capabilities.authorize(pluginId, capabilityId);
        return okResult({
          statuses: capabilities.statuses().map(status => (
            status.pluginId === pluginId && status.capabilityId === capabilityId ? updated : status
          )),
        });
      }
      if (action === 'logout') {
        const updated = capabilities.logout(pluginId, capabilityId);
        return okResult({
          statuses: capabilities.statuses().map(status => (
            status.pluginId === pluginId && status.capabilityId === capabilityId ? updated : status
          )),
        });
      }
      return failResult('invalid_action', '未知的插件能力操作');
    } catch (cause) {
      return failResult(
        action === 'authorize' ? 'plugin_capability_authorize_failed' : 'plugin_capability_operation_failed',
        cause instanceof Error ? cause.message : String(cause),
      );
    }
  });
}
