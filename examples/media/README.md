# examples/media — standalone recorder fixture

Local-only recorder proving `@swelte/media` acceptance (tasks 3.1):
record → stop → play → interrupt → record again, permission denial,
and navigation teardown, all with fake devices (`?fake` / `?fake=denied`).

```sh
npm run build     # swelte build (SSR-safe import, no AI)
npm run test:fake # fake-device lifecycle over the packed package/internals
```

Browser evidence: see `EVIDENCE.md`.
