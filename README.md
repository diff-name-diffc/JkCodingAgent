<p align="center">
  <img src="public/app-logo.png" alt="JKCodingAgent Logo" width="150" />
</p>

<h1 align="center">JKCodingAgent: An Agent-First Application For Vibe Coding</h1>

<p align="center">
  Desktop AI agent workspace powered by the bundled tnbs-agent kernel
</p>

---

JKCodingAgent is a desktop AI agent client built with Tauri 2 and React 19. Agent turns and multi-round tool execution run in the external `tnbs-agent` kernel process (connected over local gRPC); the host app exposes SSH operations, interactive SSH terminals, log snapshot search, image tools and browser opening through an embedded HTTP MCP server, alongside project file browsing, Git integration, a Python code runner and an Excalidraw architecture canvas.

## Features

- **Kernel-backed Sessions** — Streaming turns, steering, compaction, context reports and kernel subagent blocks
- **Chat Categories & Workspaces** — Per-category system prompts, tool whitelists, category workspaces and session temp directories
- **SSH Operations & Terminals** — Execution logs, interactive tmux/VT terminals, directory sync and command memos
- **Log Snapshot Investigation** — Generation-snapshotted logs with SQLite FTS5 search and paginated reading
- **Multi-Project Workspace** — File tree/editor, Git staging/commit/diff/history and native PTY terminal
- **Python Code Runner & Browser Panel** — uv venv execution with teaching explanation, plus a manual built-in browser preview panel
- **Architecture Canvas** — Excalidraw canvases with snapshot/screenshot context attached to kernel threads

`tnbs-agent` checks local commands and can request confirmation. Its local command checks do not cover SSH tools. Enabled SSH tools can run remote commands, use configured sudo privileges and sync directories without a separate confirmation prompt.

## Installation

Local packaged app bundles include the `tnbs-agent` kernel binaries (`resources/kernel/`). On first launch on macOS, if Gatekeeper shows a quarantine prompt:

```bash
xattr -rd com.apple.quarantine /Applications/JKCodingAgent.app
```

## Development

Requires Node.js + pnpm, Rust toolchain and `uv` (kernel build via `scripts/sync-kernel.sh`; browser sidecar tests). To build or refresh the `tnbs-agent` kernel binary into `src-tauri/resources/kernel/`, run `pnpm kernel:sync` (set `KERNEL_REPO_DIR` to your local `tnbs-agent` repository, or pass `JK_TNBS_KERNEL_BIN=/path/to/tnbs-agent` when launching dev builds).

```bash
pnpm install          # Install dependencies
pnpm kernel:sync      # Build & sync the tnbs-agent kernel binaries
pnpm dev              # Start Vite dev server (port 1420)
pnpm typecheck        # TypeScript typecheck
pnpm build            # Vite production build
pnpm tauri dev        # Launch full desktop app (auto-starts Vite)
pnpm tauri build      # Build production .app with bundled kernel (requires synced kernel)
pnpm app:install      # Sync kernel, build, install to /Applications and reopen
```

Checks (also run by `.github/workflows/checks.yml`):

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:sidecar     # Python browser sidecar unit + real Chrome integration tests (uv)
pnpm contract:check
pnpm styles:check
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets
```

## Local Data

Application data lives in `~/.jkcodingagent/` (SQLite `jkbot.sqlite3`, `chat-images/`, kernel data `kernel-data/`, SSH memos, skills, architecture canvases). On startup, the app backs up databases at `v16`–`v20` before upgrading them to `v21`. This upgrade removes retired command review settings and decisions from the active database and preserves execution records. Versions before `v16` and non-empty files with `user_version=0` have no migration path.
