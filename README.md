<p align="center">
  <img src="docs/images/logo.png" alt="JKCodingAgent Logo" width="150" />
</p>

<h1 align="center">JKCodingAgent: An Agent-First Application For Vibe Coding</h1>

<p align="center">
  Desktop AI agent workspace powered by the bundled tnbs-agent kernel
</p>

---

JKCodingAgent is a desktop AI agent client built with Tauri 2 and React 19. Agent turns and multi-round tool execution run in the external `tnbs-agent` kernel process (connected over local gRPC); the host app exposes SSH operations, interactive SSH terminals, log snapshot search, image tools and browser opening through an embedded HTTP MCP server, alongside project file browsing, Git integration, a Python code runner and an Excalidraw architecture canvas.

## Features

- **Kernel-backed Sessions** — Streaming turns, steering, compaction, context reports and subagent blocks from `tnbs-agent`
- **Chat Categories & Workspaces** — Per-category system prompts, tool whitelists and shared project directories
- **SSH Operations & Terminals** — Fail-closed AI command review, interactive tmux/VT terminals, directory sync and command memos
- **Log Snapshot Investigation** — Generation-snapshotted logs with SQLite FTS5 search and paginated reading
- **Multi-Project Workspace** — File tree/editor, Git staging/commit/diff/history and native PTY terminal
- **Python Code Runner & Browser Panel** — Sandboxed uv venv execution with teaching explanation, plus built-in browser preview
- **Architecture Canvas** — Excalidraw canvases with snapshot/screenshot context attached to kernel threads

## Installation

Prebuilt app bundles include the `tnbs-agent` kernel binaries (`resources/kernel/`). On first launch on macOS, if Gatekeeper shows a quarantine prompt:

```bash
xattr -rd com.apple.quarantine /Applications/JKCodingAgent.app
```

## Development

Requires Node.js + pnpm and a Rust toolchain. To build or refresh the `tnbs-agent` kernel binary into `src-tauri/resources/kernel/`, run `pnpm kernel:sync` (set `KERNEL_REPO_DIR` to your local `tnbs-agent` repository, or pass `JK_TNBS_KERNEL_BIN=/path/to/tnbs-agent` when launching dev builds).

```bash
pnpm install          # Install dependencies
pnpm kernel:sync      # Build & sync the tnbs-agent kernel binary
pnpm dev              # Start Vite dev server (port 1420)
pnpm typecheck        # TypeScript typecheck
pnpm build            # Vite production build
pnpm tauri dev        # Launch full desktop app (auto-starts Vite)
pnpm tauri build      # Build production .app with bundled kernel
pnpm app:install      # Sync kernel, build, install to /Applications and reopen
```

Useful checks:

```bash
pnpm lint / test / contract:check / styles:report
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets
```

## Local Data

Application data lives in `~/.jkcodingagent/` (SQLite `jkbot.sqlite3`, `chat-images/`, kernel data `kernel-data/`, SSH memos, skills, architecture canvases). The database uses schema `v20`: databases at `v16`–`v19` are backed up and migrated automatically on startup; older pre-migration development databases (or `user_version=0` non-empty files) are refused with a prompt to delete `jkbot.sqlite3` (plus `-wal` / `-shm`) and relaunch.

## Tech Stack

- **Frontend**: React 19 + TypeScript + Vite · Zustand · React Query · Tailwind CSS v4
- **Desktop Shell**: Tauri 2 + Rust (tonic gRPC client, rmcp HTTP MCP server, rusqlite)
- **Terminal / Editor / Canvas**: xterm.js · Monaco / Rope · Excalidraw

## License

GPL-3.0
