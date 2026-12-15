# Tasks

## 1. Backend migration

- [ ] 1.1 Bind the shell V route to the published session module and remove local provider parsing. Run shell unit tests and compare deterministic SSE fixtures.
- [ ] 1.2 Connect local policy hooks. Test one pwd within two requests and 15 seconds, and one pwd plus one ls within three requests and 25 seconds, without a driver lease.
- [ ] 1.3 Test action authorization across holder, boot, lease, argument changes and replay. Verify bounded HTTPS reads still need separate approval. Update shell backend notes.

## 2. UI migration

- [ ] 2.1 Replace local conversation state and generic markup with public components and shell snippets. Verify the same browser build handles OpenRouter and Anthropic fixtures.
- [ ] 2.2 Exercise browser lifecycle tests. Check row settlement within 250 ms, Stop within 500 ms, retained receipts and ignored late continuations.
- [ ] 2.3 Run npm run test:integration and npm run test:reload in examples/shell. Verify runtime fingerprint recovery and multi-tab sequence deduplication. Record live evidence by provider and model separately from fixture results in the shell README.
