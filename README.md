<p align="center">
  <img src="./assets/subshell/icon.svg" width="80" height="80" alt="SubShell logo" />
</p>

<h1 align="center">SubShell</h1>

<p align="center">Your AI engineering team, in one workspace.</p>
<p align="center">An AI-native engineering workspace. From idea to verified software.</p>

SubShell brings coding agents, project workspaces, terminals, Git, and repeatable engineering
workflows into one interface. It evolves the existing application while preserving its UI,
provider integrations, and local and remote execution architecture.

SubShell is an unofficial fork based on the T3 Code source code. It is not affiliated with,
endorsed by, or maintained by T3 Tools, Inc. The upstream source license and trademark notices
remain in [LICENSE](./LICENSE) and [TRADEMARK.md](./TRADEMARK.md).

## Current capabilities

- Run installed coding agents with your existing subscriptions or API credentials.
- Coordinate delegated tasks and resume durable conversations across connected clients.
- Give threads isolated Git worktrees, inspect diffs, and use existing commit and PR workflows.
- Use project terminals, the browser preview, and existing verification tools.
- Discover provider skills and run persistent workflows, schedules, and webhook tasks.
- Connect web, Electron desktop, React Native, and Nitro mobile clients to an environment.

Dedicated infrastructure management and the rest of the product roadmap are being developed
incrementally. This checkout does not yet provide native Railway, Render, or Vercel deployment
adapters.

## Run from source

Install [Vite+](https://viteplus.dev/guide/), then run from the repository root:

```sh
vp i
vp run dev
```

Open the pairing URL printed by the development runner. For Electron, run `vp run dev:desktop`.
See [development setup](./docs/operations/00_development.md) for isolated test state, mobile
development, and packaging prerequisites.

The internal `@t3tools/*` package names, `t3` CLI, configuration keys, data paths, and protocol
identifiers remain compatible with the existing application. Existing upstream cloud services
and distribution links have not become SubShell-owned services; self-hosted development is the
supported way to try this checkout.

## Contributing

Read [AGENTS.md](./AGENTS.md), [CONTRIBUTING.md](./CONTRIBUTING.md), and the matching internal
documentation before changing an area. Preserve the existing design language and working
features. Run focused tests and `vp run check:changed` before pushing.

Source code is MIT licensed. Third-party dependencies and assets retain their respective licenses.
