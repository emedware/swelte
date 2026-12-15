# Tasks

## 1. Connections

- [x] 1.1 Package the optional V client and implement initialization, capabilities and request correlation. Build a consumer without QuickJS and test unsupported versions, missing tools and reordered replies.
- [x] 1.2 Implement stdio framing and process cleanup. Run list_routes against the repository MCP server and test malformed lines, stderr, exit and timeout. Document executable and environment configuration.
- [x] 1.3 Implement Streamable HTTP. Use a controlled HTTPS fixture to test JSON and SSE replies, session expiry, cancellation, shutdown and credential isolation across redirects. Document endpoint and credential injection.

## 2. Discovery and execution

- [x] 2.1 Implement bounded discovery and source-qualified selection. Test pagination, cursor loops, duplicate names, changed definitions and unsupported schemas on both transports.
- [x] 2.2 Route named tools through host authorization. Verify invalid arguments, forged read-only hints, expired approvals and replay cannot dispatch unauthorized calls. Document the default policy.
- [x] 2.3 Normalize results and errors. Test structured and text responses, oversized output, isError, protocol failure, lost receipts and late replies after Stop. Assert no automatic replay and no secrets in traces.

## 3. Programmatic integration

- [x] 3.1 Run one QuickJS program chaining a native read, a real stdio server and a Streamable HTTP fixture. Compare with direct named calls and verify three correlated operations, one summary and no intermediate inference.
- [x] 3.2 Exercise approval, denial, duplicate decisions and cancellation from QuickJS on each transport. Check call counts, budgets and cleanup. Publish the tested mixed example in the AI guide and verify its links.
