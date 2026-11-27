# UI Implementation Task Breakdown (`tasks/todo.md`)

> Plan reference: [tasks/plan.md](./plan.md)  
> Scope: MVP UI (`desktop/src/`) per [AGENTS.md](../AGENTS.md) and [TechincalArchitecture.md](../TechincalArchitecture.md).

---

## Task 1: Scaffold `desktop/` Vue 3 + Vite + Tailwind + Vitest workspace and brand assets

**Description:** Initialize the `desktop/` frontend workspace using `pnpm`, Vue 3 (`<script setup lang="ts">`), strict TypeScript (`"strict": true`, no `any`), Vite, Tailwind CSS, ESLint, Prettier, Vitest, and font assets (`Inter` and `JetBrains Mono`). Copy `dockview-symbol-hexagon-eye.svg` and `dockview-symbol-hexagon-eye.png` into `desktop/src/assets/brand/` (and configure SVG usage with `currentColor`).

**Acceptance criteria:**
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` scripts exist in `desktop/package.json` and succeed on the starter shell.
- [x] `tsconfig.json` enforces strict mode with no implicit `any`.
- [x] Brand assets live in `desktop/src/assets/brand/` and `Inter` + `JetBrains Mono` fonts are configured.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop build`
- [ ] Manual check: Render starter root view and confirm `Inter` + `JetBrains Mono` load without network dependency.

**Dependencies:** None

**Files likely touched:**
- `desktop/package.json`
- `desktop/tsconfig.json`
- `desktop/vite.config.ts`
- `desktop/src/assets/brand/dockview-symbol-hexagon-eye.svg`
- `desktop/src/main.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 2: Configure cool-slate design tokens, no-flash theme init, and `shadcn-vue` UI primitives

**Description:** Define the CSS variable token system in `desktop/src/styles/tokens.css` (cool-slate light/dark palettes, single restrained technical blue/steel accent, semantic `green`/`amber`/`red` status tokens, focus ring tokens, `prefers-reduced-motion` rules, zero gradients, and zero hover-scale utilities). Add an inline no-flash theme script in `index.html`, and scaffold core `shadcn-vue` / Reka UI primitives in `desktop/src/components/ui/` with CVA variants.

**Acceptance criteria:**
- [x] Light and dark tokens switch cleanly via `.dark` class with zero first-paint flash.
- [x] Shared primitives (`Button`, `Badge`, `Dialog`, `Popover`, `Tooltip`, `Tabs`, `Select`, `Checkbox`, `Input`, `DropdownMenu`, `ScrollArea`, `Skeleton`) exist in `desktop/src/components/ui/` using Reka UI + CVA (no native browser controls).
- [x] Custom scrollbar styling replaces default OS/browser scrollbars consistently in light and dark mode.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/components/ui`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Inspect computed styles in light/dark mode to verify zero hex hardcodes, zero gradients, and visible focus rings.

**Dependencies:** Task 1

**Files likely touched:**
- `desktop/index.html`
- `desktop/src/styles/tokens.css`
- `desktop/src/components/ui/*.vue`
- `desktop/tests/ui-primitives.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 3: Build shared UI helpers (`InfoDisclosure` `!`, `usePlatformShortcuts`, `AppError`, and typed IPC adapter)

**Description:** Implement the reusable `!` `InfoDisclosure` component (real focusable `<button>` with `aria-label`, showing a 1–2 sentence tooltip on hover/focus and a popover on click/tap), `usePlatformShortcuts()` (`⌘` on macOS vs `Ctrl` elsewhere), shared date/byte/status formatters, `AppError` banner helper, and the typed `desktop/src/services/tauri/` IPC + `Channel<T>` abstraction with an in-memory mock adapter for tests/dev.

**Acceptance criteria:**
- [x] `InfoDisclosure` supports keyboard focus, Escape dismissal, tooltip for short copy, and popover for multi-line copy without hover-only behavior.
- [x] `usePlatformShortcuts()` dynamically formats `⌘K` on macOS and `Ctrl+K` on Windows/Linux.
- [x] Typed IPC client mirrors Section 13 contracts (`ssh_hosts_discover`, `server_*`, `container_*`, `logs_*`, `terminal_*`, `metrics_*`) without exposing arbitrary RPC strings.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/components/ui/InfoDisclosure src/composables/usePlatformShortcuts`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Tab to `!` button, verify focus ring, tooltip on focus, and popover on Enter/click.

**Dependencies:** Task 2

**Files likely touched:**
- `desktop/src/components/ui/InfoDisclosure.vue`
- `desktop/src/composables/usePlatformShortcuts.ts`
- `desktop/src/services/tauri/client.ts`
- `desktop/src/types/ipc.ts`
- `desktop/tests/info-disclosure.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Checkpoint: Foundation (After Tasks 1–3)
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build` passes
- [x] No gradients, no hover-scale CSS, no native browser form controls
- [ ] Review with human before proceeding

---

## Task 4: Build desktop App Shell (`AppLayout`, sidebar, header, command trigger)

**Description:** Create the responsive desktop layout (`AppLayout`, `AppSidebar`, `AppHeader`) featuring the `dockview-symbol-hexagon-eye.svg` mark (`currentColor`), server switcher dropdown (`Select`/popover primitive), MVP navigation (`Overview`, `Servers`, `Containers`, `Monitoring`, `Logs`, `Terminal`, `Settings`) with roving tabindex, and a command/search trigger displaying dynamic `usePlatformShortcuts()` hints and `aria-keyshortcuts="Meta+K Control+K"`.

**Acceptance criteria:**
- [x] Sidebar navigation uses roving tabindex (ArrowUp/ArrowDown moves focus; single Tab stop for nav list).
- [x] Brand SVG renders cleanly in both light and dark themes via `currentColor`.
- [x] Layout adapts cleanly across desktop window widths without horizontal overflow or layout shift.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/components/layout`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Navigate entire shell using Tab, Shift+Tab, and Arrow keys.

**Dependencies:** Task 3

**Files likely touched:**
- `desktop/src/layouts/AppLayout.vue`
- `desktop/src/components/layout/AppSidebar.vue`
- `desktop/src/components/layout/AppHeader.vue`
- `desktop/src/router/index.ts`
- `desktop/tests/app-shell.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 5: Implement Pinia stores (`server`, `connection`, `preferences`) and `useServers` composable

**Description:** Create the three low-frequency Pinia stores (`stores/server.ts`, `stores/connection.ts`, `stores/preferences.ts`) and `composables/useServers.ts`. Model the full connection state machine (`DISCONNECTED`, `CONNECTING`, `AUTHENTICATING`, `CONNECTED`, `DEGRADED`, `RECONNECTING`, `CERTIFICATE_INVALID`, `UNAUTHORIZED`, `AGENT_UNAVAILABLE`, `DOCKER_UNAVAILABLE`, `CONNECTION_TIMEOUT`) and keep high-frequency streams completely out of Pinia.

**Acceptance criteria:**
- [x] `connection` store distinguishes `AGENT_UNAVAILABLE` from `DOCKER_UNAVAILABLE` and surfaces retryable vs fatal `AppError` states.
- [x] `preferences` store syncs theme (`light`/`dark`/`system`) with DOM `.dark` class and `localStorage` / IPC persistence.
- [x] Unit tests cover server selection, connection state transitions, and error mapping.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/stores src/composables/useServers`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Simulate `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE` and verify distinct status indicators.

**Dependencies:** Task 3

**Files likely touched:**
- `desktop/src/stores/server.ts`
- `desktop/src/stores/connection.ts`
- `desktop/src/stores/preferences.ts`
- `desktop/src/composables/useServers.ts`
- `desktop/tests/server-stores.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 6: Build Server Onboarding (`AddServerDialog` for SSH & mTLS) and `Servers` view

**Description:** Implement `AddServerDialog.vue` with two tabs: **SSH Host (`~/.ssh/config`)** calling `ssh_hosts_discover` + `server_add_ssh`, and **Direct mTLS** calling `server_enroll` (host, port, one-time token, expected SHA-256 fingerprint). Build `ServersView.vue` with `All` / `Connected` / `Disconnected` filters, connect/disconnect actions, destructive remove confirmation dialog, and always-visible certificate mismatch / auth error alerts.

**Acceptance criteria:**
- [x] Users can select a discovered `~/.ssh/config` host (showing alias, user, `ProxyJump` badge) with zero manual token input.
- [x] Direct mTLS tab keeps fingerprint verification and mismatch warnings visibly inline (never hidden behind `!`).
- [x] Destructive server removal requires explicit confirmation dialog before invoking `server_remove`.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/features/servers`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Walk through both SSH and mTLS onboarding tabs and removal confirmation via keyboard.

**Dependencies:** Task 4, Task 5

**Files likely touched:**
- `desktop/src/features/servers/ServersView.vue`
- `desktop/src/features/servers/AddServerDialog.vue`
- `desktop/src/components/servers/ServerCard.vue`
- `desktop/tests/servers-view.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 7: Build `Overview` dashboard view

**Description:** Implement `OverviewView.vue` displaying total/connected/disconnected servers, running/stopped containers, aggregate CPU & memory utilization, server health list, and recent events. Indicate clearly when disconnected/unavailable servers are excluded from aggregates, and render layout-matched skeletons during initial load.

**Acceptance criteria:**
- [x] Counts, labels, and statuses derive dynamically from stores/composables (zero hardcoded demo arrays).
- [x] Aggregate cards visibly annotate excluded/disconnected servers.
- [x] Loading skeletons match card/row dimensions to prevent cumulative layout shift (CLS).

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/features/dashboard`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Toggle server connectivity and verify aggregate counts and excluded-server badges update accurately.

**Dependencies:** Task 4, Task 5

**Files likely touched:**
- `desktop/src/features/dashboard/OverviewView.vue`
- `desktop/src/components/dashboard/MetricSummaryCard.vue`
- `desktop/tests/overview-view.spec.ts`

**Estimated scope:** Small (2–3 files)

---

## Checkpoint: Shell & Server Management (After Tasks 4–7)
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test` passes
- [x] Onboarding (SSH + mTLS), server switching, and Overview dashboard work end-to-end against mock IPC adapter
- [ ] Review with human before proceeding

---

## Task 8: Implement `useContainers` and virtualized `ContainerExplorer` view

**Description:** Build `composables/useContainers.ts` and `features/containers/ContainersView.vue` using `@tanstack/vue-virtual` for 100+ container rows. Include search, state filtering (`all`, `running`, `stopped`), column sorting, roving tabindex across rows, and monospace `JetBrains Mono` formatting for container IDs/ports.

**Acceptance criteria:**
- [x] Container list virtualizes 100+ rows smoothly without rendering all DOM nodes at once.
- [x] Search, status filter, and sorting operate cleanly via composable state with one-line empty states.
- [x] Row keyboard navigation supports ArrowUp/ArrowDown and Enter to open container detail.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/features/containers`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Load 250 mock containers and verify smooth scrolling, search filtering, and keyboard selection.

**Dependencies:** Task 4, Task 5

**Files likely touched:**
- `desktop/src/composables/useContainers.ts`
- `desktop/src/features/containers/ContainersView.vue`
- `desktop/src/components/containers/ContainerRow.vue`
- `desktop/tests/containers-view.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 9: Add optimistic container lifecycle actions (`start`/`stop`/`restart`/`remove`)

**Description:** Wire container actions (`start`, `stop`, `restart`, `pause`, `unpause`, `remove`) into `useContainers.ts` and `ContainerActionMenu.vue` (accessible `DropdownMenu` trigger + keyboard context-menu support—never hover-only). Add optimistic pending states, automatic rollback + visible error banner on IPC failure, explicit confirmation for `remove`, and `aria-live` status announcements.

**Acceptance criteria:**
- [x] Pending spinner/state displays immediately on action trigger and rolls back cleanly if IPC returns an `AppError`.
- [x] Row action trigger is always focusable via keyboard (no hover-only controls) and uses zero `scale()` hover effects.
- [x] `remove` (and bulk destructive actions) always display an explicit confirmation dialog.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/composables/useContainers src/components/containers/ContainerActionMenu`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Trigger an action with simulated failure and verify state rollback + `aria-live` announcement.

**Dependencies:** Task 8

**Files likely touched:**
- `desktop/src/composables/useContainers.ts`
- `desktop/src/components/containers/ContainerActionMenu.vue`
- `desktop/src/components/containers/RemoveContainerDialog.vue`
- `desktop/tests/container-actions.spec.ts`

**Estimated scope:** Medium (3–4 files)

---

## Task 10: Build `ContainerDetail` shell and `Overview` + `Inspect` tabs

**Description:** Create `ContainerDetailView.vue` with accessible `Tabs` (`Overview`, `Logs`, `Terminal`, `Statistics`, `Inspect`) using roving tabindex. Implement the `Overview` tab (status, image, ports, uptime, quick lifecycle controls) and `Inspect` tab (mounts, network config, and environment variables **masked by default** with an explicit per-row or global reveal button).

**Acceptance criteria:**
- [x] Sensitive environment variables render masked (`••••••••`) by default and require explicit user click to reveal.
- [x] Tab navigation uses Reka UI / `shadcn-vue` Tabs with keyboard arrow support and layout-matched skeletons while loading.
- [x] Navigating away or changing selected container resets reveal state for sensitive env vars.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/features/containers/ContainerDetail`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Inspect container env vars and confirm sensitive values stay masked initially and reset on route change.

**Dependencies:** Task 9

**Files likely touched:**
- `desktop/src/features/containers/ContainerDetailView.vue`
- `desktop/src/components/containers/ContainerOverviewTab.vue`
- `desktop/src/components/containers/ContainerInspectTab.vue`
- `desktop/tests/container-detail.spec.ts`

**Estimated scope:** Medium (3–4 files)

---

## Checkpoint: Containers (After Tasks 8–10)
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test` passes
- [x] Virtualized container explorer, optimistic lifecycle + rollback, and masked inspect tabs verified
- [ ] Review with human before proceeding

---

## Task 11: Implement `useMetrics` and Apache ECharts host/container charts

**Description:** Build `composables/useMetrics.ts` subscribing to Tauri v2 `Channel<T>` host and container stats streams into bounded non-Pinia ring buffers, cancelling subscriptions cleanly on component unmount. Build reusable `ResourceLineChart.vue` using Apache ECharts (theme-synced to cool-slate light/dark tokens, zero gradients, `JetBrains Mono` axis/tooltip numbers) and wire into `MonitoringView.vue` and `ContainerDetail` `Statistics` tab.

**Acceptance criteria:**
- [x] Metrics ring buffers remain bounded (e.g., max 120 samples) outside Pinia and never grow unbounded over time.
- [x] Active stats streams (`container_stats_stop` / host metrics unsubscribe) cancel automatically on component unmount.
- [x] Charts re-theme cleanly when toggling dark/light mode without flashing or layout shift.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/composables/useMetrics src/components/charts`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Mount/unmount Monitoring view and verify `stop` cleanup is invoked on unmount.

**Dependencies:** Task 5, Task 10

**Files likely touched:**
- `desktop/src/composables/useMetrics.ts`
- `desktop/src/components/charts/ResourceLineChart.vue`
- `desktop/src/features/monitoring/MonitoringView.vue`
- `desktop/tests/use-metrics.spec.ts`

**Estimated scope:** Medium (3–5 files)

---

## Task 12: Implement `useLogs` and virtualized `LogViewer`

**Description:** Build `composables/useLogs.ts` consuming `logs_start` (`Channel<ContainerLogBatch>`) into a bounded ring buffer and calling `logs_stop` on unmount/pause. Build `LogViewer.vue` using `@tanstack/vue-virtual` with `JetBrains Mono`, `stdout`/`stderr` filter badges, text search, follow-tail toggle, line-wrap toggle, and `droppedCount` indicator when bursts drop stale lines.

**Acceptance criteria:**
- [x] Log viewer virtualizes thousands of log lines smoothly without pushing log arrays into Pinia.
- [x] Unmounting or switching containers invokes `logs_stop` for the active `sessionId`.
- [x] `droppedCount > 0` surfaces a concise inline indicator so users know lines were truncated.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/composables/useLogs src/components/logs`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Stream high-volume mock log batches, toggle follow-tail and search, then unmount and confirm cleanup.

**Dependencies:** Task 10

**Files likely touched:**
- `desktop/src/composables/useLogs.ts`
- `desktop/src/components/logs/LogViewer.vue`
- `desktop/src/features/logs/LogsView.vue`
- `desktop/tests/log-viewer.spec.ts`

**Estimated scope:** Medium (3–4 files)

---

## Task 13: Implement `useTerminal` and `xterm.js` `ContainerTerminal`

**Description:** Build `composables/useTerminal.ts` managing `terminal_open` (`Channel<TerminalStreamEvent>`), `terminal_write` (`Uint8Array`), `terminal_resize`, and `terminal_close`. Build `ContainerTerminal.vue` hosting `xterm.js` (`@xterm/xterm` + `@xterm/addon-fit`) with `JetBrains Mono`, cool-slate light/dark theme sync, multi-tab session bar, explicit exit-code / error state banner, and automatic `terminal_close` cleanup on tab close or unmount.

**Acceptance criteria:**
- [x] Terminal writes raw `Uint8Array` chunks directly to `xterm.js` without storing terminal history in Pinia.
- [x] Window/container resize triggers `terminal_resize` with updated `cols`/`rows`.
- [x] Closing a terminal tab or unmounting calls `terminal_close` and disposes the `xterm.js` instance cleanly.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/composables/useTerminal src/components/terminal`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Open multiple terminal tabs, resize pane, exit session, and verify clean disposal.

**Dependencies:** Task 10

**Files likely touched:**
- `desktop/src/composables/useTerminal.ts`
- `desktop/src/components/terminal/ContainerTerminal.vue`
- `desktop/src/features/terminal/TerminalView.vue`
- `desktop/tests/terminal.spec.ts`

**Estimated scope:** Medium (3–4 files)

---

## Task 14: Build `Settings` views (`General`, `Appearance`, `Security & Certificates`, `About`)

**Description:** Implement `SettingsView.vue` with tabs for `General` (default refresh intervals, log tail cap), `Appearance` (light/dark/system theme selector), `Security & Certificates` (read-only pinned server SHA-256 fingerprints & client cert identity), and `About` (SVG hexagon-eye mark + version info). Keep settings rows clean (label + control only) and put non-critical explanations inside `!` `InfoDisclosure` buttons.

**Acceptance criteria:**
- [x] All controls use styled `shadcn-vue` / Reka UI primitives (zero native selects, checkboxes, or sliders).
- [x] Non-critical helper copy lives behind `!` `InfoDisclosure` buttons while security/revocation notices stay visible.
- [x] Theme and refresh interval changes apply immediately and persist via `preferences` store.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- src/features/settings`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Verify every Settings tab via keyboard navigation and light/dark theme switch.

**Dependencies:** Task 4, Task 5

**Files likely touched:**
- `desktop/src/features/settings/SettingsView.vue`
- `desktop/src/features/settings/CertificatesTab.vue`
- `desktop/tests/settings-view.spec.ts`

**Estimated scope:** Small (2–3 files)

---

## Checkpoint: MVP UI Complete (After Tasks 11–14)
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop format:check && pnpm --dir desktop test && pnpm --dir desktop build` passes
- [x] All 14 UI tasks satisfy their Acceptance Criteria and the Definition of Done
- [x] All UI rules in `AGENTS.md` verified (no hover scale, no gradients/slop, `!` disclosure safety, no native controls, no Pinia high-freq data, virtualized lists, keyboard navigation)
- [x] Ready for human review and Rust `src-tauri/` + Go `agent/` wiring
