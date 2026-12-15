# Tasks

## 1. Controller

- [ ] 1.1 Implement createConversation and a fixture transport. Test simultaneous conversations, patch gaps, duplicate events and disposal without mounting Svelte.
- [ ] 1.2 Implement submit, stop and approval decisions. Test stale packets, pending decisions, denial, retry after transport failure and receipt retention. Document state transitions.

## 2. Components

- [ ] 2.1 Export Chat, Messages, Message and Composer. Mount the default chat in the AI demo and test keyboard submission, focus and Stop.
- [ ] 2.2 Add ToolCall, Approval and Program with snippets. Test a custom renderer, inert markup, exact arguments and duplicate decision suppression.
- [ ] 2.3 Add ModelSelector and Usage. Switch provider fixtures in the same mounted UI and verify stale credits disappear and unavailable costs remain unknown.
- [ ] 2.4 Document default and custom examples. Compile both from the packaged Svelte entry and verify plain Node imports still load without Svelte compilation.
