import type { ConversationRuntime, Executor, PetAgentOptions, Report } from '../src/index.js';
const executor: Executor = { run: async context => { context.acknowledge(context.inputs.map(input => input.id)); context.report({ kind: 'ready', text: 'done' }); } };
const conversation: ConversationRuntime = { respond: async () => {}, notify: async () => {} };
// @ts-expect-error Host authorization and durable storage are mandatory dependencies.
const incomplete: PetAgentOptions = { executor, conversation };
// @ts-expect-error A free-form string cannot silently invent a report state.
const invalidReport: Report = { kind: 'finished-probably', text: 'done' };
void incomplete; void invalidReport;
