# CLI: Run Command

Install: `npm install -g @deepnote/cli`

## `deepnote run [path]`

Execute notebooks (.deepnote, .ipynb, .py, .qmd).

| Option                        | Description                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `--python <path>`             | Path to Python (executable, bin directory, or venv root)                                            |
| `--cwd <path>`                | Working directory for execution                                                                     |
| `--startup-timeout <seconds>` | Seconds allowed for each of the toolkit server and the kernel to become ready (defaults 120 and 30) |
| `--block-timeout <seconds>`   | Interrupt a block and fail the run if it executes longer than this (local runs only)                |
| `--notebook <name>`           | Run only the specified notebook                                                                     |
| `--block <id>`                | Run only the specified block                                                                        |
| `-i, --input <key=value>`     | Set input variable value (repeatable)                                                               |
| `--list-inputs`               | List all input variables without running                                                            |
| `--prompt <text>`             | Run an agent block with the given prompt                                                            |
| `-o, --output <format>`       | Output format: `json`, `toon`, `llm`                                                                |
| `--dry-run`                   | Show what would be executed without running                                                         |
| `--top`                       | Display resource usage (CPU, memory) during execution                                               |
| `--profile`                   | Show per-block timing and memory usage                                                              |
| `--open`                      | Open the project in Deepnote Cloud after execution                                                  |
| `--context`                   | Include analysis context in output                                                                  |
| `--cloud`                     | Run in Deepnote Cloud, then download the snapshot locally                                           |
| `--notebook-id <uuid>`        | Cloud notebook id to run (with `--cloud`)                                                           |
| `--out <path>`                | Write the downloaded cloud snapshot to this exact path                                              |
| `--storage-mode <mode>`       | Detached-run project storage: `read-write` or `readonly`                                            |
| `--timeout <seconds>`         | Max seconds to wait for a cloud run (with `--cloud`, default 600)                                   |
| `--url <url>`                 | API base URL (default `https://api.deepnote.com`)                                                   |
| `--token <token>`             | Bearer token (or `DEEPNOTE_TOKEN` env var)                                                          |

For agent blocks, `--block-timeout` covers the whole agent loop, including model requests and tool calls. Generated Python blocks share the remaining time. Expiry cancels the agent and reports `execution-timeout`; cancellation waits for in-flight tool cleanup.

**Python resolution.** When `--python` is omitted, `deepnote run` picks the interpreter in this order:

1. `--python <path>` (a relative path such as `venv` is resolved against the directory the command was run from)
2. The `DEEPNOTE_PYTHON` environment variable (a host such as an editor or agent harness can set it for every tool it spawns)
3. The interpreter selected for the notebook in the Deepnote editor extension, read from `.vscode/deepnote.json`, `.cursor/deepnote.json`, or `.antigravity/deepnote.json` (searched from the notebook's directory upward, plus `DEEPNOTE_WORKSPACE` and `--cwd`) and matched on the file's `project.id`
4. A `.venv` or `venv` directory found from the notebook's directory upward that has `deepnote-toolkit` installed (a venv without the toolkit is skipped with a warning, so an unrelated project venv never shadows a working system Python)
5. System `python` / `python3`

Two rules narrow the search in steps 3 and 4. On Linux and macOS, a `deepnote.json` (including its folder), `.venv`, or `venv` is used only if it belongs to the current user, root, or the owner of a directory the search starts from, such as the notebook's (unless a container shows that owner as `65534`, `nobody`); one that belongs to any other user is skipped with a warning (with `-o json` or `-o toon`, shown only under `--debug`), and the search goes on. On Windows, the root of a drive (`C:\.venv`, `C:\.vscode\deepnote.json`) is not searched unless the search starts there. `--python` and `DEEPNOTE_PYTHON` accept any interpreter, whoever owns it.

On Windows, programs are looked up on `PATH` without trying the current directory first, both when the CLI starts Python and in the notebooks it runs. A cell that runs a script from the current directory by bare name (`!build.bat`) has to write `!.\build.bat`.

The same order applies to `analyze`, `dag`, and `lint` of a `.deepnote` file, except that step 5 leaves the analyzer's own default in place (linting an integrations YAML file directly runs no Python, so `--python` has no effect there). A stale extension mapping (interpreter gone) is skipped with a warning. When only the system Python was available and the toolkit server fails to start, the error explains how to point the CLI at a venv.

**Runtime failures.** A local run stops at the first failing block and never hangs: a kernel that dies, a toolkit server that goes away mid-run, and a server that fails to start are all reported within seconds. Machine output (`-o json` / `-o toon`) says why in `failureCategory`, on the run and on the failed block:

| `failureCategory`   | Meaning                                                                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `in-block`          | The block's own code raised                                                                                                                                |
| `kernel-died`       | The kernel process ended while the block ran (usually out of memory or a native crash); all variables were lost                                            |
| `execution-timeout` | The block ran longer than `--block-timeout` and was interrupted                                                                                            |
| `server-exited`     | The deepnote-toolkit server went away while the run was in progress                                                                                        |
| `server-launch`     | The server never became ready: `deepnote-toolkit` not installed for that Python, a missing server dependency, no free port, or `--startup-timeout` elapsed |
| `kernel-launch`     | The server is up but no kernel could start, or it did not become ready within `--startup-timeout`                                                          |

When the runtime knows a remedy (the `pip install "deepnote-toolkit[server]"` command, raising a timeout, checking a block for large allocations) it adds `hint`. A startup failure emits `{ success: false, error, failureCategory, hint }` and exits `1`. Human output prints the same hint after the error. `deepnote --debug run ...` streams the toolkit server's own log to stderr, prefixed `[server stdout]` / `[server stderr]`.

**Examples:**

```bash
# Run a Jupyter notebook (auto-converts)
deepnote run notebook.ipynb

# Run with a specific Python venv
deepnote run my-project.deepnote --python path/to/venv

# Fail fast in CI: 60s for the runtime to start, 5 minutes per block, machine-readable result
deepnote run my-project.deepnote --startup-timeout 60 --block-timeout 300 -o json

# Run a specific notebook within a project
deepnote run my-project.deepnote --notebook "Data Analysis"

# Run a specific block
deepnote run my-project.deepnote --block abc123

# Set input values
deepnote run my-project.deepnote --input name="Alice" --input count=42

# Set a checkbox and a multi-select input
deepnote run my-project.deepnote --input enabled=true --input regions='["US","EU"]'

# Preview without running
deepnote run my-project.deepnote --dry-run

# Profile execution
deepnote run my-project.deepnote --profile

# Run and open in Deepnote Cloud
deepnote run notebook.ipynb --open

# Run an agent block with a prompt (appends to existing file)
OPENAI_API_KEY=sk-... deepnote run my-project.deepnote --prompt "Analyze the data"

# Run an agent block standalone (no file needed)
OPENAI_API_KEY=sk-... deepnote run --prompt "Write a hello world script"
```

Use plain strings for text, date, file, slider, and single-select inputs; use `true` or `false` for checkboxes; and use
JSON arrays of strings for multi-select inputs and absolute date ranges. Unknown input names and invalid values are
rejected before execution.

A local run whose executing blocks include a SQL block against a `big-query` + `google-oauth`
integration fails before the kernel starts unless `deepnote integrations auth <id>` has already been
run — no partial execution. `--dry-run` only checks that a credential is stored and its client
fingerprint matches; it never contacts Google or writes to the token store. `--cloud` is unaffected,
since it authenticates BigQuery server-side.

## Run in Deepnote Cloud (`--cloud`)

By default `run` executes locally against a Python kernel. With `--cloud` it instead triggers a
run of an **existing** notebook in your Deepnote workspace via the public API
(`POST /v2/runs`), polls it to completion (`GET /v2/runs/{runId}`), and downloads the resulting
snapshot into the local `snapshots/` directory — the same format `deepnote diff` reads.

Requires a token: `--token <token>`, the `DEEPNOTE_TOKEN` env var, or `DEEPNOTE_TOKEN` in a `.env`
file next to the notebook. Create one in Deepnote under Settings & members > Security > API keys
(see https://deepnote.com/docs/deepnote-api).

The notebook to run is resolved in this order:

1. `--notebook-id <uuid>` — run a remote notebook directly (no local file needed).
2. A local `.deepnote` file with `--notebook "<name>"` — the named notebook's id.
3. A single-notebook `.deepnote` file — its notebook id.

The notebook must already exist in Deepnote; `--cloud` does not create it, and non-`.deepnote`
inputs are rejected. Snapshots are written as a timestamped file plus a `latest` copy, unless
`--out <path>` is given (single file). `--input`, `--block`, `--notebook`, `--url`, `--token`,
`--storage-mode`, `--push`, and `--yes` are honored; local-only flags (`--python`, `--cwd`,
`--startup-timeout`, `--block-timeout`, `--top`, `--profile`, `--open`, `--prompt`, `--list-inputs`,
`--context`) are not. `--dry-run` is
rejected with `--cloud` unless `--push` is set, where it previews the push plan instead.

Full-notebook cloud runs are detached, so Deepnote executes a copy without changing outputs in the
live editor. This does not isolate anything the notebook accesses: project files remain shared and
writable by default, and databases, integrations, external APIs, and other systems remain live.
Use `--storage-mode readonly` to make persistent project storage read-only for that detached run;
reads and temporary files still work. Block-scoped cloud runs are different: the API runs them in
live mode, they update live-editor outputs, and they cannot be combined with `--storage-mode`.

`--push` sends the local file's blocks to the Deepnote notebook before the run, so the cloud
executes what is on disk rather than what was last saved in Deepnote. The sync is destructive — a
cloud block the file does not have is deleted, and a block whose type or metadata changed is
recreated under a new id (a `--block` selection is remapped to the new id automatically). The CLI
prints the plan and asks for confirmation: `--yes` skips the question and is required when output
is piped or machine-readable; a declined confirmation exits `0` without running. `--push --dry-run`
prints the plan and exits without sending or running anything; with `-o json`/`-o toon` it emits
`{ previewed, plan: { changes, moves, warnings, isEmpty } }` instead of a run result.

`--input` follows the same rules as a local run: each value is typed by the input block it names,
and unknown names or invalid values are rejected before the run is triggered. Typing a value
requires the notebook's blocks, so `--input` needs the local `.deepnote` file — pass the file
rather than only `--notebook-id`.

**Machine output** (`-o json` / `-o toon`; `-o llm` resolves to `toon`):
`{ success, runId, status, artifactStatus, snapshotPath?, timestampedSnapshotPath?, artifactError?, error? }`.
`success` is the overall command outcome: the run succeeded **and** its snapshot was delivered.
`status` reports execution alone; `artifactStatus` reports artifact delivery: `saved`,
`synthesized` (no API artifact; an output-free snapshot was written from the local source),
`not_produced`, or `unavailable`. A completed run with status `error`/`internal_error`/`stopped`
exits `1` but still reports the `runId`, `status`, and any `snapshotPath`.

After terminal status, the CLI polls briefly for snapshot attachment; empty snapshot content is
treated as no snapshot. A successful empty or markdown-only notebook can legitimately produce
none: with a local file, the CLI synthesizes a valid output-free snapshot from that source, marks
it `artifactStatus: synthesized`, notes the synthesis in human output, and exits `0`. Any other
successful run that produces no snapshot — including with only `--notebook-id` — exits `1` with
`artifactStatus: not_produced` and an `artifactError`. An advertised snapshot that cannot be
downloaded or saved reports `artifactStatus: unavailable`, includes `artifactError`, and exits `1`.

```bash
# Run an existing cloud notebook by id and download its snapshot
DEEPNOTE_TOKEN=... deepnote run --cloud --notebook-id 0f1e2d3c-4b5a-6789-abcd-ef0123456789

# Run a .deepnote (notebook id read from the file) in the cloud, with inputs
DEEPNOTE_TOKEN=... deepnote run my-project.deepnote --cloud --input name="Alice"

# Run the whole notebook without allowing writes to persistent project storage
DEEPNOTE_TOKEN=... deepnote run my-project.deepnote --cloud --storage-mode readonly

# Push local edits to the notebook first, then run what is on disk (asks before changing it)
DEEPNOTE_TOKEN=... deepnote run my-project.deepnote --cloud --push

# Machine-readable result
DEEPNOTE_TOKEN=... deepnote run my-project.deepnote --cloud -o json
```

**Environment variables for `--prompt` / agent blocks:**

For local runs, `--prompt` needs `OPENAI_API_KEY` and uses `OPENAI_MODEL` (default `gpt-6.1-sol`).
To use Claude or another provider, set `metadata.deepnote_agent_model` on an existing agent block
and run the notebook. See [agent block providers](blocks-agent.md#providers) for models, keys,
and custom endpoints.

Cloud ignores local provider keys and endpoints; see [Cloud model support](blocks-agent.md#sharing-notebooks-with-cloud).

**Exit codes:** 0 = success, 1 = runtime error, 2 = invalid usage.

**CI:** Runs on the runner need `deepnote-toolkit[server]` installed for the Python the CLI picks (the CLI does not install it); bound them with `--startup-timeout` and `--block-timeout`. `--cloud` runs need only Node and `DEEPNOTE_TOKEN`, with no Python or toolkit on the runner, and are bounded by `--timeout` (default 600s), which only limits how long the CLI waits: a run still going when it expires keeps executing in Deepnote; `--startup-timeout` and `--block-timeout` are ignored there. Use `-o json` either way. Give `DEEPNOTE_TOKEN` to `--cloud` steps only on trusted events (protected-branch push, schedule, manual dispatch), never to jobs that run pull-request code. Full guide: https://deepnote.com/docs/deepnote-cli-ci
