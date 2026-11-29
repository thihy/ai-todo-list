export interface SkillItem { name: string; description: string; source: string; path?: string; userInvocable: boolean }
export interface AssistantCommand { name: string; description: string; hint?: string }

/**
 * Renderer-neutral descriptor for a capability panel contributed by a
 * feature plugin. The component itself is resolved by the reviewed renderer
 * composition, never by the AI implementation.
 */
export interface AssistantCapabilityCommand {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly command: string;
  readonly icon?: string;
}
