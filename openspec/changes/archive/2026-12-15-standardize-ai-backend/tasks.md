# Tasks

## 1. Session contract

- [x] 1.1 Publish the V session module and typed transport operations. Build a deterministic consumer from a packed install without QuickJS or Node at runtime.
- [x] 1.2 Document the event sequence and replay a multi-output fixture through the existing tracker. Assert one terminal event and independent output endings.

## 2. Providers

- [x] 2.1 Extract OpenRouter request and stream handling. Test fragmented tool arguments, aliases, usage and interrupted streams with offline fixtures.
- [x] 2.2 Implement direct OpenAI and Anthropic mappings. Run the same fixture assertions for both and confirm one unchanged client handles all adapters.
- [x] 2.3 Add model discovery and optional credit lookup. Verify unsupported operations make no upstream request and sanitized errors and logs contain no fixture secrets. Document configuration.

## 3. Tool lifecycle

- [x] 3.1 Wire host selection, dispatch and approval callbacks. Test unselected names, mismatched arguments, expired approvals and duplicate receipts.
- [x] 3.2 Implement cancellation and correlated resume. Race Stop with late decisions and verify at most one continuation and no dispatch after cancellation. Document the host contract.
