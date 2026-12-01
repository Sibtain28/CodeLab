# CodeLab — Project Handover & Architecture Document

## Overview
CodeLab is a collaborative browser-based IDE enabling real-time code editing, presence, syntax highlighting, workspace management, and integrated audio/video calling.

---

## Technology Stack
- **Framework:** Next.js 16.4.6 (App Router, Turbopack, React 19)
- **Language:** TypeScript (strict mode)
- **Database & ORM:** PostgreSQL (Neon) via Prisma ORM (`@prisma/client`, `@prisma/adapter-pg`)
- **Authentication:** Better Auth (email + password, scrypt hashing, HTTP-only signed cookies)
- **Code Editor:** Monaco Editor (`monaco-editor`) with custom lifecycle and Yjs bindings
- **Real-Time Collaboration:** Standalone Node.js Hocuspocus server (`@hocuspocus/server`, `@hocuspocus/provider`) + Yjs CRDTs (`yjs`, `y-protocols`)
- **Calling / Media:** LiveKit (`livekit-client`, `livekit-server-sdk`, `@livekit/components-react`)
- **Styling:** Tailwind CSS v4 (`@tailwindcss/turbopack`)
- **Icons:** Lucide React (`lucide-react`)

---

## Directory Structure
```
codelab/
├── src/
│   ├── app/                      # App router routes ((auth), dashboard, workspace/[id], docs, api/run, api/preview)
│   ├── calls/                    # LiveKit token generation and room access policies
│   ├── collab/                   # Server-side HMAC token signing for collab server
│   ├── components/
│   │   ├── auth/                 # Auth pages & setup screen
│   │   ├── dashboard/            # Project cards, dialogs, sidebar
│   │   ├── workspace/            # Workspace IDE, Monaco editor, tabs, bottom panel, live preview, diff viewer
│   │   │   └── call/             # LiveKit audio/video calling tray
│   │   └── ui/                   # Shared UI primitives (buttons, modals, toasts)
│   ├── lib/
│   │   ├── collab/               # Monaco Yjs binding, awareness, cursor sync, hashing
│   │   └── monaco/               # Monaco setup, themes, worker configs
│   └── server/
│       ├── actions/              # Server Actions (auth, files, projects, invites, calls, members, git, github, preview)
│       ├── auth.ts               # Better Auth instance
│       ├── dal.ts                # Data Access Layer (session & project authorization)
│       ├── db.ts                 # Prisma singleton
│       ├── file-save.ts          # Optimistic concurrency file save logic
│       ├── git.ts                # Git operations and two-way filesystem sync engine
│       ├── github.ts             # GitHub OAuth & PAT management engine
│       ├── members.ts            # Project member database transactions & invariants
│       └── rate-limit.ts         # In-memory sliding window rate limiter
├── collab/                       # Standalone Hocuspocus WebSocket server (port 1234)
│   ├── index.ts                  # Server entry point
│   └── server.ts                 # Real-time Yjs document sync, Postgres persistence, reconciliation
├── runner/                       # Standalone Docker execution & dev server service (port 4000)
│   ├── index.ts                  # Service entrypoint
│   ├── server.ts                 # Pure Node.js HTTP + SSE + WebSocket + Reverse Proxy server
│   ├── docker.ts                 # Docker container spawn, lifecycle, sandboxing, and process termination
│   ├── dev-session.ts            # Persistent Docker container session & interactive bash manager
│   ├── dev-server.ts             # Background dev server lifecycle & framework auto-detection
│   ├── preview-proxy.ts          # Reverse proxy with HTML <base> injection & asset scoping
│   ├── pty-bridge.py             # POSIX pseudo-terminal bridge using Python pty
│   └── types.ts                  # Execution, terminal, and dev server type definitions
├── docker/
│   ├── Dockerfile                # Execution sandbox image
│   └── dev-env.Dockerfile        # Persistent development environment image
├── prisma/
│   ├── schema.prisma             # Data models (Better Auth + CodeLab)
│   └── migrations/               # Version-controlled SQL migrations
├── scripts/                      # Helper scripts (dev-all.mjs, add-member.ts)
└── tests/                        # Automated test suites (collab, calls, members, execution, git, github, terminal, tabs, search, preview)
```

---

## Implemented Phases

### Phase 1 & 2: Workspace Layout & Monaco Code Editor
- Integrated Monaco Editor wrapped in custom React layout effect lifecycle (handles Next.js Cache Components / React `<Activity>` without unmounting bugs).
- Per-file Monaco model switching (`file:///${path}`) preserving undo stack, cursor, and scroll position.
- Keyboard shortcuts: `⌘S` (save), `⌘↵` (run), `⌘B` (explorer), `⌘J` (bottom panel), `⌘⇧K` (collab).

### Phase 3: Authentication & Project Access Control
- Better Auth email/password authentication.
- Scrypt password hashing, session cookies, route protection via `src/proxy.ts` and `src/server/dal.ts`.
- Project access control based on `project_member` table (`OWNER`, `EDITOR`, `VIEWER`).
- Non-members receive generic `not_found` errors to prevent project ID enumeration.

### Phase 4: Live Real-Time Collaboration & Invites
- Standalone Hocuspocus WebSocket server on port 1234 (`npm run collab` or `npm run dev:all`).
- Short-lived HMAC token authentication derived from `BETTER_AUTH_SECRET`.
- Yjs CRDT synchronization with `MonacoYBinding` and custom awareness cursor rendering.
- File-level rooms (`file:<projectId>:<fileId>`) and project presence rooms (`project:<projectId>`).
- Database persistence of `Y.Doc` state in `project_file.ydoc` (debounced 2s - 10s).
- Workspace shareable invite links with SHA-256 hashed tokens and role assignment.

### Phase 4.5: Offline Save Reconciliation & Conflict Detection (Committed in 38d649f)
- Polling mechanism in `collab/server.ts` (`reconcileWithSaved`) reconciling open live documents against external database saves.
- Unsaved live drafts are preserved; conflicts are flagged via `latest` in `saved` map rather than discarding edits.
- Added grace period to prevent false conflict alerts while client save markers are in flight.
- Modularized database transaction logic into `src/server/file-save.ts` with optimistic concurrency.
- Workspace IDE UI prompt allowing users to keep their draft or load the saved version.
- Added comprehensive automated test suite in `tests/collab.test.ts` for offline save handling.

### Phase 5: LiveKit Audio & Video Calling
- LiveKit Cloud integration scoped to project rooms (`codelab-project-<projectId>`).
- Role-based permissions (Owners/Editors can publish audio/video; Viewers can listen/watch only).
- In-IDE call tray, speaker detection ring, mute/unmute, camera toggle, device error handling.
- Automated tests in `tests/calls.test.mts` validating token contents, permissions, and error handling.

### Phase 5.5: Member Management & Role Controls
- **Data & Invariants Layer (`src/server/members.ts`):**
  - Database-level protection: `Project.ownerId` and any `OWNER` membership row are completely immutable (cannot be demoted, removed, or transferred).
  - Role mutations strictly scoped to `projectId` and `targetUserId`.
  - Allowed transitions strictly between `EDITOR` and `VIEWER`.
- **Server Actions (`src/server/actions/members.ts`):**
  - `listProjectMembers`: Any project member can view the member roster; owner status flagged.
  - `updateMemberRole`: Enforces `requireOwner`. Validates target user and updates role.
  - `removeProjectMember`: Enforces `requireOwner`. Deletes membership row and immediately kicks participant from active LiveKit call room if LiveKit is configured.
- **UI Integration (`ProjectInviteDialog`):**
  - Real-time member roster under "People with access" with presence avatars, emails, and roles.
  - Owner controls: Inline role selector (`Editor` / `Viewer`) and "Remove" button with inline confirmation.
  - Non-owner view: Clean read-only display.
- **Session Revocation & Collaboration Lifetime:**
  - LiveKit: Removed participant is immediately kicked from the room via LiveKit SDK `RoomServiceClient.removeParticipant`.
  - HTTP / Server Actions: Subsequent file reads/saves or project actions immediately throw `AccessError("not_found")` or `AccessError("forbidden")`.
  - Hocuspocus: Short-lived tokens (10 minutes). On reconnect or opening another file room, database re-check blocks removed members (`not a member`) and enforces `readOnly: true` on demoted viewers. Active WebSocket connections stay read-only or open until reconnect or token expiry.
- **Automated Tests (`tests/members.test.ts`):** 14 tests across 6 suites covering invariants, unauthorized mutations, role transitions, cross-project scoping, and post-removal access denial.

### Phase 6.2: Isolated Code Execution Engine (Docker Prototype)
- **Standalone Execution Service (`runner/` on port 4000):**
  - Decoupled from Next.js web application for independent horizontal scalability and failure containment.
  - Pure Node.js HTTP server (`runner/server.ts`) supporting `GET /health`, `POST /run` (SSE streaming), and `POST /stop` (cancellation).
  - Spawn-based container supervisor (`runner/docker.ts`) directly invoking the Docker CLI without bulky third-party SDK dependencies.

### Phase 6.2.1: Execution Engine Security Hardening
- **Runner Service Protection (Priority 1):**
  - Bound runner strictly to `127.0.0.1` (`RUNNER_HOST`).
  - Removed wildcard CORS headers (`Access-Control-Allow-Origin: *`).
  - Implemented shared-secret authentication (`X-Runner-Secret` / `RUNNER_SECRET`). All `/run` and `/stop` requests require valid authentication; unauthenticated requests are rejected with 401. Secret is never exposed to client browsers.
- **Abuse & Denial-of-Service Protection (Priority 2):**
  - Added sliding-window rate limiting on unauthenticated demo executions (6 executions / min per client IP) using `src/server/rate-limit.ts`.
  - Added global concurrency ceiling (`MAX_CONCURRENT_EXECUTIONS = 5`). Excess execution requests return HTTP 429.
  - Concurrency slots are guaranteed to be released on every exit path (timeout, cancellation, error, completion) via `finally` blocks.
- **Execution Identity & Stop Authorization (Priority 3):**
  - Server-generated cryptographically secure execution IDs (`crypto.randomUUID()`). Client-supplied execution IDs are ignored.
  - Executions are bound to `projectId` and `userId`.
  - `/api/run/stop` strictly validates that the requesting project owns the execution. Cross-project stop attempts are rejected with 403 Forbidden.
- **Docker Container Hardening (Priority 4):**
  - Non-root execution: Container processes run as unprivileged user `1000:1000` (`--user 1000:1000`).
  - Capabilities dropped: All default Linux capabilities dropped (`--cap-drop ALL`).
  - Privilege escalation blocked: Setuid privilege escalations prohibited (`--security-opt no-new-privileges:true`).
  - Maintained baseline sandbox: `--network none`, `--memory 256m`, `--memory-swap 256m`, `--cpus 1.0`, `--pids-limit 64`, `--read-only`, tmpfs `/tmp`.
- **Workspace Protection & Disk Limits (Priority 5):**
  - Hardened `safeJoin` with path separator enforcement, null-byte rejection, and absolute path rejection.
  - Symlink-based escape protection when populating files.
  - Entrypoint validation: Must exist in `files`, cannot start with option flags (`-`), cannot contain traversal.
  - Prevented runtime flag injection: Commands invoked via `./${entrypoint}` and `--` separators.
  - Enforced file size write limit: `--ulimit fsize=20971520:20971520` (max 20MB per written file), preventing disk-fill attacks.
  - Enforced total submitted workspace size limit (max 100 files, max 5MB total).
- **Lifecycle & Cleanup (Priority 6):**
  - Pre-cancelled execution tracking: Stop requests received during workspace preparation abort immediately before Docker spawn.
  - Client disconnection propagation: Dropped HTTP client connections automatically stop running containers.
  - Cleanup on shutdown: `cleanupAllExecutions()` terminates active containers on `SIGINT`/`SIGTERM`.
  - Stale directory sweeping: Stale temp directories in `/tmp/codelab-runner` are cleaned on startup.
- **Automated Tests (`tests/execution.test.ts`):** 26 tests covering Docker availability, Python/JS execution, error handling, network isolation, read-only rootfs, non-root execution (UID 1000), file size limits, safeJoin traversal, entrypoint validation, concurrency ceilings, early startup cancellation, timeout enforcement, active cancellation, HTTP runner authentication/ownership checks, real-time Python `input()` and Node.js `readline` interaction over WebSocket, Ctrl+C (SIGINT) signal handling, terminal token authentication and cross-project isolation, and automatic container cleanup on WebSocket disconnect.

### Phase 6.3 — Interactive Terminal Implementation (Completed)
- **Terminal UI (`src/components/workspace/xterm-view.tsx` & `bottom-panel.tsx`):**
  - Integrated `@xterm/xterm` with `@xterm/addon-fit` for responsive resizing.
  - CodeLab light theme styling (`#ffffff` background, `#20211f` text, `#26734d` forest green cursor, monospace font).
  - Handles real-time keystroke input, line buffering, local echo, Enter (`\r\n`), Backspace with character erasure (`\b \b`), and Ctrl+C (`\x03` -> SIGINT).
  - Idle interactive prompt (`codelab $ `) with built-in commands (`run`, `clear`, `help`).
  - Terminal instance lifecycle stabilized to avoid unmounting on tab change or execution state transitions.
  - Connected clear terminal button to `xterm.clear()`.
- **WebSocket Protocol & Security (`runner/server.ts`, `runner/token.ts`, `src/server/terminal-token.ts`):**
  - Added WebSocket server endpoint at path `/terminal` on the runner server.
  - Signed terminal tokens using HMAC-SHA256 derived via HKDF from `RUNNER_SECRET || BETTER_AUTH_SECRET`.
  - Token claims bind user ID, project ID, execution ID, and 60-second expiration.
  - WebSocket connection strictly validates token signature, expiration, and cross-project authorization (rejecting bad tokens with 4401 and cross-project mismatches with 4403).
- **Interactive Container I/O (`runner/docker.ts`):**
  - Spawns Docker with standard input open (`-i`) without pseudo-TTY flag, enabling clean stdin piping for Python `input()` and Node.js `readline`.
  - Added `writeExecutionStdin(executionId, data)` with carriage-return normalization (`\r\n` -> `\n`).
  - Added `sendExecutionSignal(executionId, signal)` for SIGINT (Ctrl+C) handling, cleanly exiting with KeyboardInterrupt / exit code 130.
  - Added early output buffering (`earlyBuffer`) so stdout/stderr produced during container startup is preserved and flushed to the WebSocket upon connection.
  - Disconnect cleanup: Closing or aborting the WebSocket connection automatically stops the container and frees concurrency slots.
- **Next.js Integration (`src/app/api/run/route.ts` & `src/components/workspace/workspace-ide.tsx`):**
  - Supported `interactive: true` in `/api/run`.
  - Issues signed terminal token to authenticated project members (or demo users).
  - Updated `WorkspaceIDE` to manage WebSocket lifecycle, stream stdout/stderr into `xterm.write`, and forward stdin/signals.

### Phase 6.4 — Collaborative Execution & Output Sharing (Completed)
- **Architectural Division of Concerns:**
  - **Presence Awareness:** Yjs awareness in the project presence room (`project:<projectId>`) broadcasts ephemeral execution metadata (`{ executionId, entrypoint, language, startedBy, startedAt }`). Yjs document state (`project_file.ydoc`) is NOT polluted with streaming stdout/stderr text chunks, avoiding database document bloat.
  - **Multi-Client WebSocket Fan-Out:** The runner service (`runner/docker.ts` & `runner/server.ts`) maintains a `sockets: Set<WebSocket>` for each active execution session. All stdout, stderr, and exit events are fanned out concurrently in real time to every connected member.
  - **Rolling History Buffer Replay:** The runner maintains a 2000-chunk rolling output history buffer. When an observer joins an in-progress session, the complete prior output history is replayed immediately so late joiners see the entire execution context.
  - **Strict Observer Mode (Requirement 8):** The runner tracks `ownerSocket` (bound to `active.userId`). Any observer attempting to send `stdin` is rejected server-side with `{ type: "error", error: "Terminal input is disabled in observer mode." }`, preventing unauthorized typing into running containers while allowing read-only observation.
  - **Role-Based Stop Authorization (Requirement 4):** `/api/run/stop` and runner `stopExecution` enforce that only the session initiator (`request.userId === active.userId`) OR an authorized project owner (`isProjectOwner: true`) can stop the execution. Other members receive HTTP 403 Forbidden.
  - **Cross-Project Isolation & Authorization (Requirements 5 & 6):**
    - `GET /api/run/active?projectId=...`: Validates project membership via DAL and returns active session details and token for that project only.
    - `POST /api/run/token`: Issues scoped terminal tokens verifying user role and project access.
    - Runner validates HMAC signature, expiration, and project binding (`claims.pid === active.projectId`), rejecting foreign tokens with 4403.
  - **Session Lifecycle & Disconnect Grace Period (Requirement 7):**
    - If all clients (initiator + all observers) disconnect from the runner, a 2-second grace period timer starts. If no clients reconnect before the grace period expires, the container is automatically terminated to prevent orphaned processes.
    - If an observer reconnects within the grace period, the timer is cancelled and streaming resumes seamlessly.
  - **UI Integration (`WorkspaceIDE`, `BottomPanel`, `Toolbar`):**
    - When a peer starts execution, `useCollaboration` detects `remoteExecution` via awareness and automatically opens the bottom panel in Terminal tab.
    - Terminal displays an "Observing" badge with the initiator's name and read-only status.
    - Non-initiator project members who are not owners see a disabled Stop button with clear explanatory tooltip guidance.
    - Full terminal FitAddon resizing and CodeLab light editorial theme preserved across tabs.

### Phase 7.1 — TypeScript Runtime Support (Completed)
- **Dedicated Runtime Strategy:**
  - Standardized on `node:22-alpine` for TypeScript execution, leveraging Node 22's native type stripping engine with `--no-warnings --experimental-transform-types`.
  - Zero dynamic package downloads at runtime (100% offline), preserving strict network isolation (`--network none`).
  - Supports TypeScript type annotations, interfaces, type aliases, generics, enums, and namespaces without external bundlers.
- **Multi-File TypeScript Support:**
  - Supports standard ESM relative TypeScript imports (`import { ... } from "./file.ts"`).
  - Preserves normal Node.js standard library APIs (`node:readline`, `node:fs`, `node:path`, `node:crypto`, `node:os`).
- **Clear Error Reporting:**
  - Syntax/compilation errors are reported clearly in the terminal with code snippets and pointer indicators (`SyntaxError [ERR_INVALID_TYPESCRIPT_SYNTAX]`).
  - Runtime exceptions provide full stack traces with exit code 1.
- **Interactive Stdin & Collaborative Support:**
  - Fully compatible with Phase 6.3 interactive terminal (`node:readline` / stdin) and Phase 6.4 multi-client collaborative observation.
- **Automatic Language & Entrypoint Detection:**
  - Updated `detectRunnable()` in `WorkspaceIDE` to prioritize active `.ts` files (excluding `.d.ts`), with fallbacks to standard project entrypoints (`main.ts`, `index.ts`, `src/index.ts`, `src/main.ts`, `app.ts`).
  - Strict separation: TypeScript files run exclusively through the TypeScript container runner (`node:22-alpine` with `--experimental-transform-types`) and never route through the JavaScript-only Node 20 runner.
- **Preserved Isolation & Security:**
  - All existing Docker hardening guarantees are preserved: `--network none`, `--read-only`, non-root user `1000:1000`, `--cap-drop ALL`, tmpfs `/tmp`, and 20MB file write limit.

### Phase 7.2 — C++ Runtime Support (Completed)
- **Isolated Compiler & Runtime Strategy:**
  - Standardized on `frolvlad/alpine-gxx:latest` (~80MB lightweight Alpine image with GCC 14.2.0), providing modern C++20 support (`-std=c++20 -O2`).
  - 100% offline execution without network access (`--network none`); no external dependencies downloaded during user execution.
- **Two-Stage Safe Compilation & Execution:**
  - Safe shell orchestration inside container: `g++ -O2 -std=c++20 <entrypoint> <helperFiles...> -o ./app && exec ./app`.
  - Output binary `./app` is written to `/workspace:rw` (mounted with mode 0777).
  - `exec ./app` replaces the shell process so standard POSIX signals (SIGINT / Ctrl+C) and exit codes propagate directly to the running application without shell interference.
- **Multi-File C++ Support:**
  - Helper translation units (`.cpp`, `.cc`, `.cxx`) in the workspace are automatically detected and compiled alongside the entrypoint if they do not define a colliding `main()`.
  - Header files (`.h`, `.hpp`) in `/workspace` are resolved by `g++` via default include paths.
- **Clear Compilation & Runtime Error Output:**
  - Compilation errors (missing semicolons, syntax errors, type errors) are printed to `stderr` with line numbers, code snippets, and caret indicators, exiting with a non-zero exit code.
  - Runtime exceptions (`std::runtime_error`, uncaught exceptions, segfaults) cleanly stream the exception message to `stderr` and terminal output with appropriate exit codes.
- **Interactive std::cin & Collaborative Execution:**
  - Real-time `std::cin` input streaming supported over interactive WebSockets for single and multi-prompt workflows.
  - Ctrl+C (SIGINT) handled via `sendExecutionSignal(executionId, "SIGINT")`, cleanly terminating interactive loops.
  - Phase 6.4 collaborative live execution and observer streaming works seamlessly with C++ sessions.
- **Automatic Language & Entrypoint Detection:**
  - Prioritizes active `.cpp`, `.cc`, or `.cxx` tabs, falling back to standard entrypoints (`main.cpp`, `app.cpp`, `src/main.cpp`, or any `.cpp` in the workspace).
  - Updated Monaco editor and tokenizer (`src/lib/highlight.ts`) with C++ language mapping (`"cpp"`).

### Phase 7.3 — Go Runtime Support (Completed)
- **Isolated Compiler & Runtime Strategy:**
  - Standardized on `golang:1.24-alpine` (official, stable pinned Alpine image providing Go 1.24).
  - 100% offline execution without network access (`--network none`); no external dependencies downloaded during user execution.
- **Cache & Temp Filesystem Configuration:**
  - Configured Go build caches (`GOCACHE=/workspace/.gocache`, `GOPATH=/workspace/.gopath`) within the writable `/workspace:rw` mount.
  - Sized temporary filesystem mount to `--tmpfs /tmp:rw,noexec,nosuid,size=64m` with `GOTMPDIR=/tmp`, ensuring linker and toolchain temporary files map cleanly under strict memory and read-only container root constraints.
- **Two-Stage Safe Compilation & Execution:**
  - Compilation and execution via shell orchestration:
    ```bash
    GOCACHE=/workspace/.gocache GOPATH=/workspace/.gopath GOTMPDIR=/tmp go build -o ./app <sources...> && exec ./app
    ```
  - The compiled binary `./app` is written to `/workspace` and executed with `exec ./app`, replacing the shell process to propagate POSIX signals (SIGINT / Ctrl+C) and exit codes directly.
- **Multi-File Go Support:**
  - Automatically identifies all helper `.go` files in the workspace (excluding `_test.go` and files defining their own `func main()`) and passes them to `go build` alongside the selected entrypoint.
- **Clear Compilation & Runtime Error Output:**
  - Compiler errors (e.g. syntax errors, type errors, undefined variables) output standard `go build` diagnostic messages to `stderr` with line numbers and exit code 1.
  - Runtime panics output panic traces and stack traces to `stderr` with exit code 2.
- **Interactive Stdin & Collaborative Execution:**
  - Full support for interactive input (`fmt.Scan`, `fmt.Scanln`, `bufio.Scanner`) over WebSockets.
  - Real-time Ctrl+C (SIGINT) handling via WebSocket signal forwarding.
  - Seamless Phase 6.4 collaborative live execution and observer history replay for Go sessions.
- **Automatic Language & Entrypoint Detection:**
  - Prioritizes active `.go` tabs, falling back to standard entrypoints (`main.go`, `app.go`, or any `.go` file in the workspace).
  - Configured Monaco editor and syntax tokenizer (`src/lib/highlight.ts`) with Go language mapping (`"go"`).

### Phase 7.4 — Rust Runtime Support (Completed)
- **Isolated Compiler & Runtime Strategy:**
  - Standardized on `rust:1.85-alpine` (official, stable pinned Alpine image providing `rustc 1.85.1`).
  - 100% offline compilation and execution (`--network none`); no external package or crate downloads during user execution.
- **Two-Stage Safe Compilation & Execution:**
  - Fast single/multi-file compilation via shell orchestration:
    ```bash
    rustc -O ./${entrypoint} -o ./app && exec ./app
    ```
  - Output binary `./app` is written to `/workspace:rw` (mounted with mode 0777).
  - `exec ./app` replaces the shell process so standard POSIX signals (SIGINT / Ctrl+C) and exit codes propagate directly to the running binary without intermediate shell buffering.
- **Multi-File Rust & Module Resolution:**
  - Standard Rust module declarations (e.g. `mod calc;` or `mod math;`) resolve relative to the entrypoint directory (`/workspace` or `/workspace/src`), supporting multi-file architectures.
- **Clear Compilation & Runtime Diagnostic Reporting:**
  - Compiler errors output standard `rustc` diagnostic format with source spans, line numbers, and error codes (`error[E0308]: mismatched types`) to `stderr` with exit code 1.
  - Runtime panics output `thread 'main' panicked at ...` to `stderr` with exit code 101.
- **Interactive Stdin & Collaborative Support:**
  - Interactive input (`std::io::stdin()`, `BufRead`, `read_line`) streams seamlessly over WebSockets.
  - Interactive Ctrl+C (SIGINT) signal forwarding supported.
  - Multi-client broadcast, observer read-only mode, and rolling history replay work seamlessly with Rust sessions.
- **Automatic Language & Entrypoint Detection:**
  - Prioritizes active `.rs` tabs, falling back to standard entrypoints (`src/main.rs`, `main.rs`, `app.rs`, or any `.rs` file in the workspace).
  - Configured Monaco editor and syntax tokenizer (`src/lib/highlight.ts`) with Rust language mapping (`"rust"`).

### Phase 8.1 — File & Folder Operations (Completed & Fully Verified)
- **Backend Server Actions:**
  - Implemented `deleteFile` and `renameFile` in [src/server/actions/files.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/files.ts) with strict authorization checks (`requireProjectAccess(..., { write: true })`), path validation (`isValidFilePath`), collision detection, and project `updatedAt` synchronization.
  - Implemented `deleteFolder` and `renameFolder` with atomic multi-file prefix transactions (`$transaction`), safely deleting and renaming all nested files matching folder prefixes (`folderPath/`).
  - Strict RBAC: `VIEWER` members cannot create, rename, or delete files or folders. Server actions enforce write permission (`WRITE_ROLES = ["OWNER", "EDITOR"]`) and reject viewer attempts with `AccessError("forbidden")`.
- **File Explorer UX Enhancements:**
  - Header actions: "New file" (`FilePlus`), "New folder" (`FolderPlus`), and "Collapse folders" (`ChevronsDownUp`).
  - Context Menu: Right-clicking or clicking the hover menu button (`MoreVertical`) opens a floating context menu supporting:
    - Files: Rename, Copy Path, Delete (with red destructive styling).
    - Folders: New File in Folder, New Folder in Folder, Rename Folder, Copy Path, Delete Folder.
  - Inline Renaming: Tree nodes transition into inline input controls with Escape / Enter keyboard ergonomics.
  - Safe Deletion Modal: Accessible `Modal` confirmation dialogue prevents accidental deletions of files and directories.
  - Clipboard integration: Copy Path copies relative paths with visual toast/confirmation feedback.
- **Collaborative Real-Time Sync & Reconciliation:**
  - Integrated `onFileMutation` and `broadcastFileMutation` via Yjs presence awareness.
  - Monotonic `nonce` stamping prevents cyclic echo loops during file/folder broadcast events.
  - When a collaborator creates, renames, or deletes files or folders, all peers update their file tree, tab titles, and active editors in real time without reloading the page.
  - Tab & Active File Consistency: Deleting a file or folder cleanly removes open tabs and gracefully falls back to adjacent open tabs. Renaming a file or folder updates open tabs in-place while keeping active editor models and cursor state intact.
- **Automated Test Coverage:**
  - Created `tests/files.test.ts` (**13/13 tests passing**) covering path/folder validation, tree hierarchy sorting, database file creation, duplicate rejection, single file renames, single file deletions, recursive folder renames, folder deletions, collision detection, and viewer write role exclusion.

### Phase 8.2 — Editor Tabs & Unsaved Changes (Completed & Fully Verified)
- **Tab Lifecycle & Pure Algorithms:**
  - Created [src/lib/tabs.ts](file:///Users/sibtainahmedqureshi/codelab/src/lib/tabs.ts) containing isolated, unit-tested pure algorithms for tab operations:
    - `openTabInList`: Prevents duplicate tabs for the same file path while activating the target.
    - `closeTabInList`: Smooth active tab fallback — falls back to the adjacent tab to the right, or left if at the end of the list, or `null` if closing the last tab.
    - `closeOtherTabsInList`, `closeTabsToRightInList`, `closeAllTabsInList`: Clean bulk tab operations.
    - `getNextTabInList`, `getPrevTabInList`: Circular tab cycling with wrap-around.
    - `renameTabInList`: Updates tab title/path in-place preserving exact tab order and active tab selection.
    - `renameFolderInTabs`: Automatically updates all open descendant file tabs when parent directories are renamed.
    - `removeDeletedFromTabs`: Closes single deleted files or recursive directory descendants while safely falling back to adjacent active tabs.
- **Tab Bar UI & Interaction (`EditorTabs`):**
  - Updated [src/components/workspace/editor-tabs.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/editor-tabs.tsx) with:
    - Horizontal mouse-wheel scrolling (`onWheel` deltaY translation into scrollLeft) and hidden scrollbar overflow.
    - Context Menu on right click (`Close`, `Close Others`, `Close to the Right`, `Close All`).
    - Tab close button (`X`) with hover state and click prevention from triggering tab activation.
    - Dirty indicators: subtle amber indicator dot distinguishing local unsaved edits vs synced files.
    - Accessible ARIA tabs and roles (`role="tablist"`, `role="tab"`, `aria-selected`).
- **Unsaved Changes Protection & Dirty State Invariants:**
  - Differentiated local typing from remote collaboration:
    - `dirty` tracks any in-memory buffer differing from the database hash (`hashText(files[p]) !== savedHash[p]`).
    - `localDirty` tracks paths modified locally by typing in Monaco, preventing remote collaborator edits from spuriously flagging local user save dialogues.
  - Unsaved Changes Modal:
    - Triggered on closing individual dirty tabs, `Close Others`, `Close to Right`, or `Close All`.
    - Offers 3 clear actions: **Save**, **Don't Save / Discard**, and **Cancel**.
    - **Save:** Flushes buffer via `saveFile(path)`. If save succeeds, clears dirty flag and closes tab. If save fails (network/error), aborts tab close, retains buffer, and alerts user.
    - **Discard:** Reverts local editor buffer to the saved DB version (`savedContentRef`) and closes the tab.
    - **Cancel:** Dismisses dialogue, keeping the tab open, active, and buffer completely intact.
    - Bulk close protection: If saving any dirty tab in a bulk close fails, only successful tabs close; failed tabs remain open with dirty buffers preserved.
  - Window Unload Guard: `beforeunload` event handler bound only when `dirty.size > 0` to alert users attempting to close or refresh the browser tab.
- **Monaco & Collaboration Integration:**
  - Model Caching & ViewState: Monaco models are preserved in memory per open file path. Switching tabs restores previous cursor position and scroll state without recreating the editor.
  - Yjs Collaboration Persistence: Collaborative sessions attach to Monaco models without recreation or tearing down shared state during tab switches.
  - Keyboard UX:
    - `Cmd+S` / `Ctrl+S`: Save active file.
    - `Alt+W` / `Cmd+W` / `Ctrl+W`: Safe close current tab (triggers confirmation if dirty).
    - `Ctrl+Tab` / `Cmd+Shift+]`: Cycle to next tab.
    - `Ctrl+Shift+Tab` / `Cmd+Shift+[`: Cycle to previous tab.
- **Automated Test Coverage:**
  - Created `tests/tabs.test.ts` (**27/27 tests passing** across 6 suites) verifying tab lifecycle, deduplication, active tab fallback, bulk operations, cycling, dirty tracking, local vs remote dirty differentiation, save/discard/cancel flows, buffer preservation on save failure, and rename/delete synchronization.

### Phase 8.3 — Quick Open & Project-Wide Search (Completed & Fully Verified)
- **Quick Open Modal (`Cmd/Ctrl+P`):**
  - Implemented [src/lib/quick-open.ts](file:///Users/sibtainahmedqureshi/codelab/src/lib/quick-open.ts) providing deterministic, tiered file matching and ranking:
    1. Exact filename match (case-sensitive then case-insensitive)
    2. Exact basename match (without file extension)
    3. Filename prefix match with length ratio scoring
    4. Filename substring match
    5. Path prefix match
    6. Path substring match
    7. Subsequence fuzzy match on filename (with word boundary, camelCase uppercase lookahead, and consecutive character bonuses)
    8. Subsequence fuzzy match on full path
    - Deterministic tie-breaking: higher score first, shorter path length second, alphabetical third.
  - Implemented [src/components/workspace/quick-open-dialog.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/quick-open-dialog.tsx):
    - Centered command palette modal overlay with backdrop blur.
    - Keyboard-first navigation: `ArrowDown`/`ArrowUp` with circular wrap-around, `Enter` to open, `Escape` to close.
    - Tab deduplication: Selecting an open file activates its existing tab without creating duplicate tabs; unopen files open and activate cleanly.
    - Preserves Monaco viewState and collaborative Yjs buffers.
    - Handles empty queries (shows all files), empty projects, and queries with no matches.
- **Project-Wide Content Search Panel (`SearchPanel`):**
  - Implemented [src/lib/search.ts](file:///Users/sibtainahmedqureshi/codelab/src/lib/search.ts) providing line-by-line regex search with:
    - 1-based line number and 1-based column tracking.
    - Case-sensitive / case-insensitive search.
    - Whole-word matching with boundary support for word characters and symbols (`\b` and lookaround assertions).
    - Safe escaping for special regex characters (`.*+?^${}()|[]\`).
    - Concise line snippets with match bounds and truncation of long minified lines without breaking offset alignment.
  - Implemented [src/server/actions/search.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/search.ts):
    - Server action `searchProject` validating inputs with Zod (`query.length <= 200`, `limit <= 500`).
    - Strict authorization via `requireProjectAccess`: rejects unauthenticated requests and verifies project membership.
    - Complete cross-project isolation: queries `where: { projectId }` in Prisma. Non-members receive `AccessError("not_found")`.
    - Returns sanitized snippets and line offsets without exposing internal database IDs or file hashes.
  - Client-Side Unsaved Buffer Reconciliation (`reconcileSearchResults`):
    - Seamlessly reconciles server-persisted matches with in-memory editor buffers (`files` and `dirty`).
    - Re-scans dirty files client-side, marks them with `isUnsaved: true` and an amber status dot.
    - Prunes results when unsaved edits remove matching text or when files are deleted.
    - Includes matches from newly created local files not yet written to the database.
    - Demo workspace (`/workspace/demo`) searches client memory directly without database calls.
  - UI & Interaction in Sidebar ([src/components/workspace/search-panel.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/search-panel.tsx)):
    - Integrated clean sidebar switcher: **Explorer** (`FolderTree`) vs **Search** (`Search`).
    - Search input with inline toggles: Match Case (`[Aa]`), Match Whole Word (`[\b]`), and clear (`X`).
    - Results grouped by file with expand/collapse toggles, match counts, and highlighted `<mark>` syntax previews.
    - Selecting any match row calls `openFile(path, line, col)`: opens or focuses the tab, centers the line in Monaco via `revealLineInCenter`, and positions cursor at exact column.
    - Debounced queries (200ms) with clear loading, empty, and error retry states.
- **Keyboard Shortcuts & Discoverability:**
  - `Cmd+P` / `Ctrl+P`: Toggle Quick Open modal.
  - `Cmd+Shift+F` / `Ctrl+Shift+F`: Switch to Search panel and focus search input.
  - `Cmd+B` / `Ctrl+B`: Toggle sidebar visibility.
  - Extended Monaco editor command bindings for `quickOpen` and `search`.
  - Added Quick Open and Search shortcuts to `EmptyEditor` state for user discoverability.
- **Automated Test Coverage:**
  - Created `tests/search.test.ts` (**32/32 tests passing** across 7 suites) covering exact/prefix/fuzzy matching, camelCase acronyms, word boundary bonuses, tie-breaking, tab deduplication, line/column tracking, case sensitivity, whole word, regex escaping, long line truncation, unsaved buffer reconciliation, rename/delete eviction, Monaco navigation contracts, and authorization/input limits.

### Phase 8.4 — Git Integration & Version Control (Completed & Fully Verified)
- **Backend Git Engine ([src/server/git.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/git.ts)):**
  - Isolated per-project Git working trees on disk under `.codelab-git-repos/<projectId>`.
  - Safe process execution: uses `execFile("git", args)` with explicit string argument arrays (no shell interpretation or command injection possible).
  - Security hardening: disables hooks via `core.hooksPath=/dev/null` and `--no-verify`, sanitizes environment variables, enforces 15-second execution timeout and 5MB buffer limits.
  - Directory traversal prevention: `resolveSafeRepoFilePath` and `getProjectRepoDir` block relative traversal attempts (`..`, leading slashes, non-cuid IDs).
  - Mutex concurrency control: per-project async mutex chain (`acquireProjectGitLock`) guarantees serialization of Git index and working tree operations without race conditions.
  - Two-way database-to-disk sync:
    - `syncDatabaseToDisk`: flushes PostgreSQL `ProjectFile` records to disk before Git operations.
    - `syncDiskToDatabase`: syncs checked-out disk working trees back to PostgreSQL in an atomic Prisma transaction with version increments.
  - Git repository operations:
    - `initGitRepository`: initializes clean repository (`git init -b main`) with user identity configuration without damaging existing project files.
    - `getProjectGitStatus`: porcelain status parser grouping changes into `staged`, `unstaged`, and `untracked` with status badges (`modified`, `added`, `deleted`, `untracked`).
    - `stageFiles`, `stageAll`, `unstageFiles`, `unstageAll`: staging and unstaging supporting both standard git restore/reset and initial uncommitted tree fallback (`git rm --cached`).
    - `commitStaged`: verifies staged changes exist, validates non-empty message, accepts author details or defaults, and produces SHA-1 hash.
    - `getFileDiff`: extracts original, modified, and unified diff text for staged index changes, unstaged working tree changes, or historical commits.
    - `getCommitHistory` and `getCommitDetails`: returns chronological commit history and file change statuses.
    - `restoreFileFromCommit`: restores individual file content from any past commit into working tree and database.
    - `listBranches`, `createBranch`, `switchBranch`, `deleteBranch`: local branch management; blocks checkout when uncommitted changes exist, prevents deleting active branch.
- **Type-Safe Server Actions ([src/server/actions/git.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/git.ts)):**
  - Full set of 12 server actions with Zod schema validation: `getGitStatusAction`, `initGitRepoAction`, `stageFilesAction`, `stageAllAction`, `unstageFilesAction`, `unstageAllAction`, `commitAction`, `getFileDiffAction`, `getCommitHistoryAction`, `getCommitDetailsAction`, `listBranchesAction`, `createBranchAction`, `switchBranchAction`, `deleteBranchAction`, `restoreFileAction`.
  - Data Access Layer (DAL) authorization: `requireProjectAccess` guarantees non-members cannot probe repositories, and Viewers have read-only access (mutations require `write: true`).
- **Monaco Diff Viewer ([src/components/workspace/diff-viewer.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/diff-viewer.tsx)):**
  - Native Monaco diff viewer via `monaco.editor.createDiffEditor`.
  - Side-by-side and inline view mode toggling.
  - Header with relative path, status badge (Staged / Working Tree / Commit), Stage/Unstage button, Discard Changes button (with confirmation), and Close (`X`).
  - Isolated memory models (`diff-orig://` and `diff-mod://`) disposed on unmount to prevent memory leaks.
- **Source Control Sidebar Panel ([src/components/workspace/source-control-panel.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/source-control-panel.tsx)):**
  - Integrated 3-way sidebar switcher: **Explorer**, **Search**, and **Source Control** (`GitBranch`).
  - Branch dropdown selector with branch list, active checkmark, create new branch input, and delete branch button.
  - Tab switcher: **Changes** vs **History**.
  - Commit message box with `Cmd/Ctrl+Enter` shortcut and "Commit" button disabled when empty or nothing staged.
  - Grouped file lists: **Staged Changes**, **Changes** (modified/deleted), and **Untracked** with stage `[+]`, unstage `[-]`, and discard actions.
  - Commit History list: displays recent commits with short hash, author, date, and commit message; expand commit to see changed files and click to view historical diff; restore file action button.
- **Workspace IDE Integration ([src/components/workspace/workspace-ide.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/workspace-ide.tsx)):**
  - Keyboard shortcut: `Cmd+Shift+G` / `Ctrl+Shift+G` toggles Source Control panel.
  - Monaco editor command `git` bound to `KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyG`.
  - Toolbar branch indicator updated to clickable button opening Source Control panel.
  - Active Diff state seamlessly switches editor view between standard code editor and `DiffViewer`.
- **Automated Test Coverage:**
  - Created `tests/git.test.ts` (**25/25 tests passing** across 8 test suites): repository initialization, safe path resolution and traversal rejection, status detection, staging and unstaging, commit validation, diff generation, commit history and commit details, branch management and uncommitted change guards, and per-project mutex locking.
  - Completely isolated: tests run exclusively inside temporary directories in `tmpdir()` and never touch the host CodeLab git repository.

### Phase 8.5 — Full Terminal & Development Environment (Completed & Fully Verified)
- **Hardened Dev Environment Image ([docker/dev-env.Dockerfile](file:///Users/sibtainahmedqureshi/codelab/docker/dev-env.Dockerfile)):**
  - Dedicated Docker image `codelab-dev-env:latest` with Node.js 22, npm, Python 3.14, pip, Git 2.54, GCC/G++ 15.2, Make, Bash, and Curl.
  - Hardened non-root user `developer` (UID 1000, GID 1000) with write permissions to `/workspace`.
  - Resource isolation: memory limit 512MB, CPU limit 1.5 cores, PID limit 128, no `--privileged`, no host Docker socket mounted inside the container.
- **Python PTY Bridge ([runner/pty-bridge.py](file:///Users/sibtainahmedqureshi/codelab/runner/pty-bridge.py)):**
  - High-performance POSIX pseudo-terminal allocator using Python's standard library `pty` and `fcntl` modules without heavy native C++ dependencies like `node-pty`.
  - Full support for interactive signals (Ctrl+C / `SIGINT`), EOF (Ctrl+D), terminal colors, cursor movements, and dynamic window resizing via escape sequence `\x1b[8;<rows>;<cols>t`.
- **Persistent Project Dev Session Manager ([runner/dev-session.ts](file:///Users/sibtainahmedqureshi/codelab/runner/dev-session.ts)):**
  - **Single Container Per Project:** One persistent development container per project running `tail -f /dev/null` as PID 1, preventing heavy container-per-tab overhead while allowing all terminal sessions to share installed packages (`node_modules`), background dev servers, and local networking.
  - **Multi-Terminal Tab Execution:** Multiple independent interactive Bash shells spawned via `docker exec` within the project container.
  - **History Buffer & Reconnection:** Circular history buffer (2000 chunks) enabling instant replay when switching tabs or reconnecting.
  - **Idle Container Cleanup:** 15-minute inactivity timer cleans up idle Docker containers to conserve host resources.
- **Bi-Directional Database-Disk File Sync Filter ([src/server/git.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/git.ts)):**
  - Refined recursive file scanner `listFilesRecursively` and two-way synchronizers `syncDatabaseToDisk` and `syncDiskToDatabase`.
  - Automatically filters out dependency and build artifacts: `node_modules`, `.next`, `__pycache__`, `.venv`, `venv`, `.pytest_cache`, `.turbo`, `dist`, `build`, `target`, `.cache`, `.DS_Store`, `Thumbs.db`.
  - Binary file detection and 2MB file size guard prevent binary executables or compiled artifacts from polluting PostgreSQL `project_file`.
- **Type-Safe Terminal Server Actions ([src/server/actions/terminal.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/terminal.ts)):**
  - `createTerminalSessionAction`: provisions container on runner, generates HMAC terminal token, flushes database files to disk.
  - `listTerminalSessionsAction`: lists active terminal sessions for the project.
  - `closeTerminalSessionAction`: closes specific session and kills its underlying process.
  - `renameTerminalSessionAction`: updates session title.
  - `syncTerminalFilesystemAction`: synchronizes container disk changes back into PostgreSQL and returns updated file tree to the IDE.
  - Strict Data Access Layer (DAL) security: Viewers are read-only; mutations require Owner or Editor roles.
- **Multi-Terminal UI & Workspace IDE Integration:**
  - **DevTerminalView ([src/components/workspace/dev-terminal-view.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/dev-terminal-view.tsx)):** xterm.js terminal with FitAddon, connecting to runner WebSocket (`/terminal?token=...&sessionId=...`), streaming stdin/stdout, and handling window resize.
  - **BottomPanel ([src/components/workspace/bottom-panel.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/bottom-panel.tsx)):** Multi-terminal tab bar with session title, status indicator (connected/connecting/disconnected), close `×` button, `+` button to add sessions, double-click inline rename, "Clear terminal" eraser, and "Sync Files" button.
  - **WorkspaceIDE ([src/components/workspace/workspace-ide.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/workspace-ide.tsx)):** Debounced filesystem sync automatically updates File Explorer, tabs, and Source Control panel while preserving dirty in-memory Monaco editor buffers.
- **Automated Test Coverage ([tests/terminal.test.ts](file:///Users/sibtainahmedqureshi/codelab/tests/terminal.test.ts)):**
  - **9/9 tests passing**: container provisioning & reuse, multi-terminal session lifecycle, session renaming, HMAC token signing with `sessionId` & `canWrite`, HTTP endpoints & WebSocket interactive Bash execution, canonical tree persistence & mutation from container, sync filter ignoring `node_modules`/`.git`, and session cleanup.

### Phase 8.6 — GitHub Integration & Remote Operations (Completed & Fully Verified)
- **Secure Server-Side GitHub Auth & Token Engine ([src/server/github.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/github.ts)):**
  - Uses existing Better Auth PostgreSQL `Account` table (`providerId = "github"`).
  - Validates GitHub Personal Access Tokens (PAT) directly against the GitHub REST API (`https://api.github.com/user`).
  - Strict server-side credential isolation: credentials are never passed to the client and never saved to `.git/config` on disk.
  - Safe in-memory authentication injection: `getAuthenticatedGitArgs` passes credentials transiently per Git invocation using `-c http.extraHeader="Authorization: Basic <base64>"`.
  - Comprehensive output sanitization: `sanitizeGitOutput` strips PATs, Basic auth strings, and URL-embedded credentials from command errors and logs.
  - GitHub remote URL parser supporting HTTPS (`.git` suffix or bare, trailing slashes, dots in repository names like `next.js`) and SSH formats.
- **Remote Operations & Conflict Resolution Engine ([src/server/git.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/git.ts)):**
  - **Remote Origin Management:** `setRemoteOrigin`, `removeRemoteOrigin`, and `getRemoteStatus` providing real-time disk status (`hasRemote`, `remoteUrl`, `remoteRepo`, `ahead`, `behind`, `currentBranch`, `upstreamBranch`, `remoteBranches`).
  - **Ahead / Behind Tracking:** Dynamically calculated via `git rev-list --left-right --count HEAD...origin/<branch>`.
  - **Remote Synchronization:** Safe `fetchFromRemote`, `pullFromRemote` (with fast-forward check, conflict detection, and automatic database disk sync), and `pushToRemote` (with upstream branch tracking `-u origin <branch>` and non-fast-forward detection).
  - **Import & Clone:** `cloneGitHubRepository` clones repositories with `--depth 50`, configures local identity, and synchronizes files directly into the CodeLab PostgreSQL database.
  - **Merge Conflict Engine:** Detects active merges via `.git/MERGE_HEAD`, parses conflict count and marker snippets (`<<<<<<< HEAD`), supports one-click resolution (`ours` / current, `theirs` / incoming, and `manual` content), automatically stages resolved files, commits upon 0 remaining conflicts, and provides `abortMerge` (`git merge --abort`).
- **Data Access Layer & Server Actions ([src/server/actions/github.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/github.ts), [src/server/actions/git.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/git.ts)):**
  - DAL role verification: Viewers are restricted to read-only status checks; mutation actions (connect, import, set origin, pull, push, resolve conflict, abort) require `OWNER` or `EDITOR` permissions.
- **UI Components & Workspace Integration:**
  - **Dashboard Import Dialog ([src/components/dashboard/github-dialogs.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/dashboard/github-dialogs.tsx)):** Accessible via dashboard "Import" button; displays connected account chip, repository search with language & privacy badges, and one-click clone into a new workspace.
  - **Reusable Connect GitHub Modal:** For fast connection of GitHub account token anywhere in the IDE.
  - **Source Control Remote Bar ([src/components/workspace/source-control-panel.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/source-control-panel.tsx)):** Displays linked GitHub repository with external link, ahead/behind indicators (`↑N ↓M`), Sync (Pull then Push), Fetch, Pull, and Push action buttons.
  - **Merge Conflict Resolution UI:** Prominent banner with conflicting file list, conflict count badges, "Accept Current", "Accept Incoming", and "Abort Merge" controls.
  - **Remote Branches in Switcher:** View remote branches (`origin/main`, `origin/feature`) alongside local branches.
- **Automated Test Coverage ([tests/github.test.ts](file:///Users/sibtainahmedqureshi/codelab/tests/github.test.ts)):**
  - **18/18 tests passing** across 5 test suites:
    1. GitHub remote URL parsing (HTTPS, SSH, dot-named repos, trailing slashes, invalid URL rejection).
    2. Credential security & output sanitization (in-memory auth headers, token redaction, Basic auth header masking).
    3. Remote origin management (uninitialized status, set-url, update-url, remove remote).
    4. Local upstream tracking & remote sync (bare upstream repo, push, ahead/behind calculations, fetch).
    5. Merge conflict detection, resolution (`theirs`, `ours`, `manual`), and merge aborting.

### Phase 8.7 — Live Website Preview & Dev Server Environment (Completed & Fully Verified)
- **Framework Auto-Detection & Dev Server Engine ([runner/dev-server.ts](file:///Users/sibtainahmedqureshi/codelab/runner/dev-server.ts)):**
  - Project framework detector (`detectProjectDevCommand`):
    - Inspects `package.json` scripts: prioritizes Next.js (`npm run dev`, default port 3000), Vite (`npm run dev -- --host 0.0.0.0`, default port 5173), general dev scripts (`npm run dev`), or start scripts (`npm start`).
    - Inspects Python web frameworks (`app.py`, `main.py`, `server.py`, `wsgi.py`): defaults to `python3 app.py` on port 5000 with host binding.
    - Inspects static web files (`index.html`): starts built-in Python static web server `python3 -m http.server 3000 --bind 0.0.0.0`.
  - Process lifecycle management inside container:
    - Runs development servers as non-root user `developer` inside the persistent container (`codelab-dev-${projectId}`).
    - Configures environment variables: `PORT`, `HOST=0.0.0.0`, `BROWSER=none`.
    - Captures stdout and stderr in a circular in-memory buffer (300 lines) with timestamped logs.
    - Real-time port discovery: parses dynamic output (e.g. `Local: http://localhost:5173/`) and queries active listening ports via Python socket probe inside the container.
    - Clean shutdown & restart: sends `SIGTERM` followed by `SIGKILL` to process trees and cleans up listening sockets.
    - Interactive shell synchronization: automatically detects web servers started directly by users in interactive bash terminal sessions.
- **Secure Reverse Proxy & HTML Transformer ([runner/preview-proxy.ts](file:///Users/sibtainahmedqureshi/codelab/runner/preview-proxy.ts)):**
  - **Dynamic Container Resolution:** Queries Docker container IP address with TTL caching to route requests directly to container listening ports without publishing containers to host `0.0.0.0`.
  - **HTML Transformation & Scoping:**
    - Injects `<base href="/api/preview/<projectId>/<port>/">` into the `<head>` of HTML responses to resolve relative script, stylesheet, and media assets.
    - Injects client-side navigation script intercepting link clicks, `window.location`, and `fetch`/`XMLHttpRequest` to keep navigation safely scoped inside the preview subpath and notify the parent IDE frame via `postMessage`.
  - **Header Sanitization:**
    - Disables upstream response compression (`accept-encoding: identity`) to allow reliable HTML body rewriting.
    - Strips iframe-blocking headers (`X-Frame-Options`, `Content-Security-Policy: frame-ancestors`) from container responses so the web app can render securely inside the IDE preview iframe.
    - Forwards cookies, query parameters, request bodies, and custom headers.
- **Data Access Layer & Authenticated Proxy Handler ([src/app/api/preview/[projectId]/[[...path]]/route.ts](file:///Users/sibtainahmedqureshi/codelab/src/app/api/preview/[projectId]/[[...path]]/route.ts)):**
  - Enforces project membership verification via Better Auth session and `requireProjectAccess` (DAL). Non-members and unauthorized requests are blocked before reaching the runner.
  - Viewers, Editors, and Owners have permission to preview running applications.
  - Safe URL proxying: forwards requests to runner endpoint `http://127.0.0.1:4000/preview/:projectId/:port/...` protected by `X-Runner-Secret`.
  - User-friendly error pages: renders styled error banners when dev servers are unreachable, connection is refused, or ports are closed.
- **Server Actions for Dev Server Control ([src/server/actions/preview.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/preview.ts)):**
  - `startDevServerAction`: flushes database files to disk, provisions container, and starts dev server (requires `write: true`).
  - `stopDevServerAction`: stops running dev server (requires `write: true`).
  - `restartDevServerAction`: restarts dev server with updated command or port (requires `write: true`).
  - `getDevServerStatusAction`: queries current server status, open port, and log buffer (read-only for all project members).
- **Workspace IDE Live Preview UI ([src/components/workspace/live-preview.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/live-preview.tsx)):**
  - **Toolbar Navigation:** Start/Stop/Restart buttons, real-time status badge (green pulse for running, spinner for starting, red for error, gray for stopped), address bar with direct URL path editing, reload button, port switcher, and open in new external tab button.
  - **Responsive Viewport Controls:** Switch between Responsive (100%), Desktop (1280px), Tablet (768px), and Mobile (375px) presets with centered framing.
  - **Live Server Logs Drawer:** Collapsible server output drawer with autoscroll and clear button for instant debugging of build errors, stack traces, and HTTP logs.
  - **Iframe Sandboxing & Auto-Refresh:** Automatically refreshes preview iframe when the development server transitions to `running`.
  - **Dual Placement:** Available in the Bottom Panel tab tray and as an Editor tab or via toolbar button / `Cmd+Shift+V` / `Ctrl+Shift+V` shortcut.
- **Automated Test Coverage ([tests/preview.test.ts](file:///Users/sibtainahmedqureshi/codelab/tests/preview.test.ts)):**
  - **12/12 tests passing** across 4 test suites:
    1. Framework and start command detection (Vite, Next.js, static HTML, Python, fallback).
    2. Dev server state transitions and status reporting.
    3. HTML transformation, `<base href>` injection, and client-side message script injection.
    4. HTTP runner endpoints (start, status, stop), secret token authentication, and project ID path sanitization.

### Phase 8.8 — GitHub OAuth Login, Repository Onboarding & GitHub-Style User Profile (Completed & Fully Verified)
- **GitHub OAuth Login Integration ([src/server/auth.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/auth.ts), [src/server/actions/auth.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/auth.ts)):**
  - Added "Continue with GitHub" button to login and sign-up pages using Better Auth `socialProviders.github`.
  - Server-side token isolation: scopes include `read:user`, `user:email`, and `repo` for seamless cloning and syncing.
  - Next.js App Router handler registered at `src/app/api/auth/[...all]/route.ts`.
  - Graceful fallback: handles setups where OAuth credentials are not yet configured in `.env`, displaying clear configuration instructions while maintaining full email/password sign-in and PAT import options.
- **Post-Login Repository Onboarding Flow ([src/app/onboarding/github/page.tsx](file:///Users/sibtainahmedqureshi/codelab/src/app/onboarding/github/page.tsx), [src/components/auth/github-onboarding-view.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/auth/github-onboarding-view.tsx)):**
  - Automatically loads user's GitHub repositories with visibility tags (Public / Private), description, and language badges.
  - Search filter and 1-click repository selection.
  - Direct import into CodeLab with customizable project name and language detection, automatically redirecting to the new IDE workspace or offering a "Skip to Dashboard" button.
- **GitHub-Style User Profile ([src/app/profile/page.tsx](file:///Users/sibtainahmedqureshi/codelab/src/app/profile/page.tsx), [src/components/profile/user-profile-view.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/profile/user-profile-view.tsx)):**
  - Accessible via the profile dropdown menu in the top navigation bar.
  - Full-featured GitHub profile layout:
    - **Sidebar:** Large avatar, display name, username (`@username`), bio, followers/following count, company, location, website/blog, Twitter handle, and member since date.
    - **Overview Tab:** Popular / connected repositories in GitHub card format, language color dots, and CodeLab workspace launcher.
    - **Repositories Tab:** Searchable list of all repositories with language filters and 1-click "Import to CodeLab" buttons.
    - **Projects Tab:** List of all active CodeLab projects with role badges and quick workspace launchers.
- **Fixed Terminal Initialization & Resilience ([runner/dev-session.ts](file:///Users/sibtainahmedqureshi/codelab/runner/dev-session.ts), [src/server/actions/terminal.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/terminal.ts), [src/components/workspace/bottom-panel.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/workspace/bottom-panel.tsx)):**
  - **Docker Pre-Check:** Validates Docker availability and returns descriptive, friendly messages if the Docker daemon is stopped.
  - **Universal Image & Shell Compatibility:** Replaced hardcoded `-u developer` with `-u 1000:1000` and shell fallback `if command -v bash >/dev/null 2>&1; then exec bash --norc -i; else exec sh -i; fi`, ensuring compatibility across both `codelab-dev-env:latest` and lightweight Alpine images (`node:22-alpine`).
  - **Error Event Handling:** Attached `child.on("error")` to prevent unhandled spawn errors from crashing the runner service.
  - **UI Error & Observer States:** Replaced indefinite "Initializing dev terminal..." spinner with styled error alerts, diagnostic reason messages, and an interactive "Retry Connection" button.
  - **Viewer/Observer Support:** Displays an idle state for Viewers without failing permissions or freezing the UI.

### Phase 8.9 — Runner Auto-Supervisor, Container Port Mapping & Live Preview Proxy Reliability (Completed & Verified)
- **Automatic Runner Process Supervision ([src/server/runner-supervisor.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/runner-supervisor.ts), [package.json](file:///Users/sibtainahmedqureshi/codelab/package.json)):**
  - Resolved `runner service unreachable at 127.0.0.1:4000`: updated `npm run dev` to run `scripts/dev-all.mjs` (launching Next.js, Collab, and Runner together), while adding `dev:next` for standalone Next.js dev.
  - Added `ensureRunnerAvailable()` across terminal actions (`createTerminalSessionAction`, `listTerminalSessionsAction`, `closeTerminalSessionAction`, `renameTerminalSessionAction`), preview server actions (`startDevServerAction`, `stopDevServerAction`, `restartDevServerAction`, `getDevServerStatusAction`), `/api/preview/[projectId]/[[...path]]`, and `/api/run` so the Next.js backend automatically starts `tsx runner/index.ts` in the background if port 4000 is not yet responding.
- **Secure Loopback Container Port Bindings ([runner/dev-session.ts](file:///Users/sibtainahmedqureshi/codelab/runner/dev-session.ts)):**
  - Resolved Docker Desktop (macOS/Windows) bridge IP unreachability (`172.17.x.x`): bound standard development server ports (`3000`, `3001`, `5173`, `5174`, `5000`, `8000`, `8080`, `4200`, `8888`) strictly to host loopback ephemeral ports (`-p 127.0.0.1::<port>`) during persistent container creation so `docker port` maps reliably without exposing containers to `0.0.0.0`.
  - Upgraded container inspection in `ensureProjectDevContainer()` to automatically replace legacy containers created without port bindings.
- **In-Container Exec Proxy Fallback & Terminal-Started Server Discovery ([runner/preview-proxy.ts](file:///Users/sibtainahmedqureshi/codelab/runner/preview-proxy.ts), [runner/dev-server.ts](file:///Users/sibtainahmedqureshi/codelab/runner/dev-server.ts)):**
  - Enhanced `resolveContainerTarget()` with TCP reachability testing (`canConnectTcp`) and an in-container HTTP exec forwarder fallback (Node.js / Python) for arbitrary/unmapped ports opened in user terminals.
  - Updated `checkAndSyncDevServerStatus()` to discover active listening ports started directly from interactive terminals (`npm run dev`, `python3 -m http.server`, `npx vite`, etc.) and automatically switch Live Preview to `running` on the active port.
  - Updated `isPortListeningInContainer()` and `startDevServer()` in `runner/dev-server.ts` to run with `-u 1000:1000`, `/bin/sh` + `/bin/bash` fallback, and Node/Python/nc port probing so minimal Alpine containers work identically to `codelab-dev-env`.
- **GitHub Import Dialog Improvements ([src/components/dashboard/github-dialogs.tsx](file:///Users/sibtainahmedqureshi/codelab/src/components/dashboard/github-dialogs.tsx), [src/server/actions/github.ts](file:///Users/sibtainahmedqureshi/codelab/src/server/actions/github.ts)):**
  - Added "Import by URL (Public/Private)" tab alongside repository browsing, optional OAuth connection button inside the import dialog, and clearer error messages for private/inaccessible repositories.
- **Live E2E Docker Verification:**
  - Executed a full isolated Docker end-to-end test: created a persistent dev container session, executed terminal commands via WebSocket (`/terminal`), started an HTTP server directly inside the terminal on port 3000, verified auto-detection via `/dev/server/status`, and confirmed HTTP 200 HTML transformation via `/preview/:projectId/3000/`.

---

## Automated Verification Status (All Passing)
- **Live Preview Suite:** `npm run test:preview` — **12/12 tests passing** (4 suites: framework auto-detection, server lifecycle, base href injection, target resolution, HTTP runner auth, and safe project ID sanitization).
- **GitHub Remote Suite:** `npm run test:github` — **18/18 tests passing** (5 suites).
- **Git Suite:** `npm run test:git` — **25/25 tests passing** (8 suites).
- **Terminal Suite:** `npm run test:terminal` — **9/9 tests passing** (container isolation, multi-terminal tabs, interactive bash execution, PTY signals, filesystem sync, and security tokens).
- **Search Suite:** `npm run test:search` — **32/32 tests passing** (7 suites).
- **Tabs Suite:** `npm run test:tabs` — **27/27 tests passing** (6 suites).
- **Files Suite:** `npm run test:files` — **13/13 tests passing** (2 suites).
- **Execution Suite:** `npm run test:execution` — **60/60 tests passing** (Docker isolation, Python/JS/TS/C++/Go/Rust execution, Rust standard library, multi-file Rust modules, Rust compilation errors, Rust runtime panics, interactive Rust stdin over WebSocket, multiple Rust inputs, Rust Ctrl+C SIGINT handling, Rust collaborative live execution, Go standard library, multi-file Go, Go compilation errors, Go runtime panics, interactive Go `fmt.Scan`, multiple `fmt.Scan` inputs, Go Ctrl+C SIGINT handling, Go collaborative live execution, C++20 features, multi-file C++, C++ errors/signals/collab, type annotations, interfaces, enums, multi-file TS, TS errors, interactive TS readline, security hardening, non-root UID 1000, concurrency, timeouts, HTTP runner auth, interactive terminal WebSocket, multi-client broadcast, history replay, observer stdin blocking, stop authorization, and disconnect cleanup).
- **Members Suite:** `npm run test:members` — **14/14 tests passing** (6 suites).
- **Collaboration Suite:** `npm run test:collab` — **18/18 tests passing** (4 suites).
- **Calls Suite:** `npm run test:calls` — **16/16 tests passing** (4 suites).
- **TypeScript:** `npm run typecheck` — **0 errors** (`next typegen && tsc --noEmit`).
- **Linter:** `npm run lint` — **0 errors** (`eslint`).
- **Production Build:** `npx next build --webpack` — **Successful** (exit code 0), generating all static and dynamic routes.

---

## Known Limitations & Remaining Issues
1. **Local Docker Requirement:**
   - The execution engine requires Docker to be running on the host machine. If Docker daemon is unavailable, the runner reports `{ docker: false }` with helpful diagnostics.
2. **In-Memory Rate Limiting:**
   - `src/server/rate-limit.ts` uses an in-process Map; should be backed by Redis or Postgres for multi-instance deployments.
3. **Collaborative Stdin Input (Future Phase):**
   - Only the execution owner can provide terminal stdin (strict observer mode). Collaborative typing or shared control can be added with explicit turn-taking or permissions in a subsequent phase.
4. **External Third-Party Libraries (Future Phase):**
   - Runtimes currently execute with Node.js/Python/C++/Go/Rust standard libraries only under `--network none`. Pre-installed modules or vendored dependency support can be introduced in a future phase.
5. **Auth Enhancements:**
   - No password reset or email verification loops currently implemented.

---

## Recommended Next Tasks

1. **Phase 7.5 — Collaborative Terminal Input & Hand-Off:**
   - Allow execution session owners to hand off terminal input control to collaborators or enable shared terminal input with visual cursor indicators.
2. **Phase 8.0 — Git Integration & Workspace Version Control:**
   - Add branch management, commit/push/pull interfaces, and diff inspection in the IDE.
