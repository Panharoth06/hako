# Implementation Plan: dockview Desktop UI (MVP)

## Overview

Build the `dockview` desktop frontend in `desktop/src/` (Tauri 2 + Vue 3 + TypeScript + Vite + Tailwind CSS + `shadcn-vue` / Reka UI + Pinia + Apache ECharts + `xterm.js`) strictly aligned with **MVP Scope** ([TechincalArchitecture.md Section 18](../TechincalArchitecture.md#18-mvp-scope)) and the UI, brand, and performance guardrails in [AGENTS.md](../AGENTS.md).

Because the Rust core (`desktop/src-tauri/`) is not yet scaffolded, the UI plan introduces a typed Tauri IPC service boundary (`desktop/src/services/tauri/`) with an in-memory test/dev adapter so every UI slice can be built, tested in Vitest, and verified independently before wiring live Rust commands and `tauri::ipc::Channel<T>` streams.

---

## Architecture Decisions

- **Design Tokens & Brand:** Neutral cool-slate light/dark palettes (customizing `shadcn-vue` defaults away from warm gray), one restrained technical blue/steel accent, semantic `green`/`amber`/`red` status tokens, `Inter` + `JetBrains Mono` typography, and `dockview-symbol-hexagon-eye.svg` rendered with `currentColor` (zero gradients, zero glassmorphism, zero hover-scale animations).
- **Primitive Reuse (`shadcn-vue` / Reka UI):** All interactive controls (selects, checkboxes, radios, dialogs, popovers, tooltips, tabs, scroll areas) live in `desktop/src/components/ui/` built on Reka UI + CVA. Default native browser controls are prohibited.
- **Minimal Copy & `!` Progressive Disclosure:** Short labels and one-line empty states everywhere; non-critical explanations live inside a focusable `!` `<button>` (`InfoDisclosure`: hover/focus tooltip for 1–2 sentences, click popover for longer details). Critical security warnings (cert mismatch, `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE`), errors, and destructive confirmations remain visibly inline.
- **Stream & Memory Discipline:** Pinia stores (`servers`, `connection`, `preferences`) hold low-frequency state only. High-frequency streams (metrics, logs, `xterm.js` terminal bytes) flow through scoped Tauri v2 `Channel<T>` subscriptions inside `composables/` using bounded non-reactive ring buffers and virtualized lists (`@tanstack/vue-virtual`), cancelled on unmount.
- **Verification Standard:** Every task clears `pnpm typecheck`, `pnpm lint`, and `pnpm test` (Vitest) plus the project-wide Definition of Done before moving on.

---

## Task List

### Phase 1: Foundation & Design System
- [x] Task 1: Scaffold `desktop/` Vue 3 + Vite + Tailwind + Vitest workspace and brand assets
- [x] Task 2: Configure cool-slate design tokens, no-flash theme init, and `shadcn-vue` UI primitives
- [x] Task 3: Build shared UI helpers (`InfoDisclosure` `!`, `usePlatformShortcuts`, `AppError` handling, and typed Tauri IPC/Channel adapter)

### Checkpoint: Foundation
- [x] Workspace builds clean (`pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`)
- [x] Light/dark themes switch without first-paint flash; zero gradients or hover-scale rules in CSS
- [ ] Human review before building views

### Phase 2: App Shell, Server Onboarding & Overview
- [x] Task 4: Build desktop App Shell (`AppLayout`, sidebar with SVG mark, `⌘K`/`Ctrl+K` header trigger, roving-tabindex nav)
- [x] Task 5: Implement Pinia stores (`server`, `connection`, `preferences`) and `useServers` composable
- [x] Task 6: Build Server Onboarding (`AddServerDialog` for `~/.ssh/config` & mTLS enrollment) and `Servers` management view
- [x] Task 7: Build `Overview` dashboard view with aggregate server/container health and CLS-matched skeletons

### Checkpoint: Shell & Server Management
- [x] All tests pass; keyboard navigation works end-to-end across sidebar, server switcher, and onboarding dialog
- [x] `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE` and cert-mismatch warnings stay visibly rendered

### Phase 3: Container Explorer & Detail
- [x] Task 8: Implement `useContainers` and virtualized `ContainerExplorer` view (100+ rows, search/filter/sort)
- [x] Task 9: Add optimistic container lifecycle actions (`start`/`stop`/`restart`/`remove`) with rollback & `aria-live`
- [x] Task 10: Build `ContainerDetail` shell and `Overview` + `Inspect` tabs (masked env vars by default)

### Checkpoint: Containers
- [x] Virtualized container table, keyboard roving tabindex, optimistic actions, and masked inspect view verified in Vitest

### Phase 4: Live Monitoring, Logs, Terminal & Settings
- [x] Task 11: Implement `useMetrics` and Apache ECharts host/container charts with bounded ring buffers
- [x] Task 12: Implement `useLogs` and virtualized `LogViewer` (`Channel<ContainerLogBatch>` + unmount cleanup)
- [x] Task 13: Implement `useTerminal` and `xterm.js` `ContainerTerminal` (`Uint8Array` stream, resize, multi-tab)
- [x] Task 14: Build `Settings` views (`General`, `Appearance`, `Security & Certificates`, `About`)

### Checkpoint: MVP UI Complete
- [x] All acceptance criteria met across Phases 1–4
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and `pnpm build` pass cleanly
- [x] Ready for Rust `src-tauri/` IPC integration

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Rust `src-tauri/` commands don't exist yet during initial UI build | High | Define strict TypeScript IPC & `Channel<T>` interfaces in `services/tauri/` backed by a typed in-memory mock adapter for dev/Vitest until Rust commands are wired. |
| High-frequency logs/stats/terminal streams lagging WebView | High | Keep metrics/logs out of Pinia; use bounded ring buffers, `@tanstack/vue-virtual`, and raw `Uint8Array` writes to `xterm.js`. |
| Accidental native browser controls or AI UI slop | Medium | Centralize all UI controls in `src/components/ui/`, forbid raw `<select>`/`<input type="checkbox">` and CSS `scale()` hover transforms in ESLint/review checks. |
| Theme flash on Tauri window startup | Low | Inline synchronous theme-class bootstrap script in `index.html` reading persisted preference before Vue mounts. |

---

## Open Questions

- None for MVP UI planning (Images, Volumes, Networks, and `HostCommandService` views are deferred until Milestone 1 is stable per `AGENTS.md`).
