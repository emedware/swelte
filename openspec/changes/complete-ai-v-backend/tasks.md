# Tasks

## 1. Independent packaging

- [ ] 1.1 Separate session and evaluator directories, publish the server-only V export and document the public import. Compile a minimal installed deterministic consumer without QuickJS headers, then run it without Node.
- [ ] 1.2 Update plugin V staging and C archive paths. Build the optional agent fixture from the same package and verify the ordinary session build excludes agent sources.
- [ ] 1.3 Make tarball tests pack into a private temporary directory. Verify an existing archive remains untouched and compile a TypeScript consumer against both public entries.

## 2. Native provider execution

- [ ] 2.1 Implement the V service and provider-scoped registry. Test deterministic events, model discovery, configured credit lookup, unsupported credits and rejected capability, cost and latency routes. Assert zero network calls on rejection.
- [ ] 2.2 Implement OpenRouter streaming in V. Capture requests at a local HTTP fixture and verify model, credentials, text, usage, split frames, sanitized failure and premature EOF.
- [ ] 2.3 Implement OpenAI Responses and Anthropic Messages in V. Run the same consumer against both fixtures and check request shapes, credential isolation and provider-specific completion signals.
- [ ] 2.4 Connect cancellation and ordered event delivery. Replay V output through the frontend tracker and verify independent output endings, monotonically increasing sequence numbers, one terminal, and Stop during idle I/O. Document server configuration and event semantics.

## 3. Native tools and continuation

- [ ] 3.1 Connect the generated dispatcher through the generic registry. Replace hardcoded shell aliases and argument handling with host metadata. Inspect each provider request for selected schemas only and test alias collisions, malformed arguments and unselected calls.
- [ ] 3.2 Implement the provider follow-up loop. Test a non-shell tool with fragmented input and verify one invocation, the original call ID in the next request, bounded follow-ups and a final response.
- [ ] 3.3 Implement serialized approval, receipt and resume transitions. Test early resume, mismatched replay, stale and denied decisions, duplicate claims, cancellation before and after dispatch, and expiry. Count actual dispatches and subsequent HTTP requests.
- [ ] 3.4 Correct retained TypeScript routing, tool advertising, EOF and lifecycle behavior. Run parity fixtures and compile existing consumer imports. Document migration and the host callbacks for future QuickJS and MCP consumers.

## 4. Acceptance before dependent changes

- [ ] 4.1 Run the installed V executable outside workspace resolution against deterministic and all three local provider fixtures, including an approval and resume. Record build commands, request counts and event assertions. A skipped native run leaves this task open.
- [ ] 4.2 Run package, session, boundary and optional agent regression suites. Record fixture coverage separately from live provider evidence and confirm no shell dependency in the generic runtime.
