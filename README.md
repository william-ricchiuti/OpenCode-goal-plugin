# opencode-goal-plugin

[![npm version](https://img.shields.io/npm/v/opencode-goal-plugin)](https://www.npmjs.com/package/opencode-goal-plugin)
[![CI](https://github.com/william-ricchiuti/OpenCode-goal-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/william-ricchiuti/OpenCode-goal-plugin/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A `/goal` command for [OpenCode](https://opencode.ai/): set an objective, walk away, and the plugin keeps the agent working until it says the goal is done and what it checked, reports a blocker, or hits a limit you set. A second, read-only agent can check the work before the goal is closed; that verifier is optional and off by default.

> [!IMPORTANT]
> **Maintenance only.** OpenCode ships its own `/goal` as of [v2.2.1](https://github.com/anomalyco/opencode/releases/tag/v2.2.1) (2026-10-29, [#59437](https://github.com/anomalyco/opencode/pull/59437)). On 2.2.1 and later, use the built-in command unless you need what it does not do: an optional verifier that opens the files itself in a separate read-only session, multiple goals and ordered sequences, configurable turn, time, token and cost limits, agent tools, and Plan-mode holds. Bug and security fixes only; no new features. The built-in has a model review the conversation every round. This plugin checks completion independently only when you turn on [`completionAudit`](#completion-auditor-optional), so turn it on if you switch from the built-in. Running both side by side: see [Install](#running-alongside-the-built-in-goal).

**Why it existed.** From May to October 2026 OpenCode had no built-in way to run an objective unattended. This plugin filled that gap for OpenCode 1 and 2, and was used for multi-hour autonomous runs in which a bare "done" was never accepted: the agent had to state what it had checked.

## Engineering highlights

- **Fail-closed persistence.** Atomic state writes, an append-only lifecycle ledger for recovery, and a per-session lease built on immutable claim files. A second process on the same session stays passive instead of writing a diverging copy; a corrupt state file is set aside and rebuilt from the ledger, and a lock the plugin does not recognize is refused, not overwritten. [How it works](#how-it-works)
- **Optional independent verifier.** With `completionAudit: true`, a goal is archived only after a separate child session, default-deny with `read`, `glob` and `grep`, reviews the completion claim and answers `[audit:approved]`. Verifier failures reject by default, and on OpenCode 2 a verifier whose prompt or permissions were changed always rejects. It is off by default; without it the plugin only requires the agent to write down what it checked, and does not test whether that is true. [Completion auditor](#completion-auditor-optional)
- **Mutation contract.** `npm run test:mutation` applies the 136 named regressions in [`scripts/mutation-contract.mjs`](scripts/mutation-contract.mjs) (fail-open audits, lost leases, resurrected goals, …) one at a time and fails the release unless a test catches every one.
- **Cross-platform CI.** The unit suite runs on Node 18–24 on Linux; the filesystem-sensitive lifecycle and lease tests also run on macOS and Windows. `npm run release:check` adds coverage, consumer TypeScript compilation against the packed tarball, installed-package host and tool contracts, a deterministic behavior benchmark and `npm audit`. [`ci.yml`](.github/workflows/ci.yml)
- **One core, two hosts.** OpenCode 1 and OpenCode 2 load the same entrypoint; `src/v2-bridge.js` adapts OpenCode 2's hook domains onto the V1 hook contract, so the state machine, persistence and tools are shared code, not a fork. Most of that adapter was contributed by [Michel Weinachter](#contributors).
- **Real-host acceptance without paid models.** `npm run smoke:v2-host` drives a real `opencode serve` with a localhost deterministic model provider; the same approach was used for a goal soak of about 2.5 hours with injected write failures and mid-goal reloads ([#81](https://github.com/william-ricchiuti/OpenCode-goal-plugin/issues/81)). The model in these runs is scripted, so they test the plugin, not how well a real model works towards a goal.

**Try it:** [`demo/`](demo/) is a failing test suite and one `/goal` that fixes it.

This project is independently implemented for OpenCode. Product names used elsewhere identify their respective owners; no feature-parity or endorsement claim is implied.

## Compatibility snapshot

This plugin relies on experimental OpenCode hooks. Re-test against the exact OpenCode build and provider/backend stack you plan to use for unattended work.


| Surface | Status |
|---|---|
| Node.js | Declared support: `>=18`; CI covers Node 18, 20, 22, and 24 |
| Operating systems | Filesystem-sensitive lifecycle tests run on Linux, macOS, and Windows |
| Package entrypoint | Installed-tarball contracts verify both export paths, consumer TypeScript resolution, hooks, and all 11 tools (OpenCode 2 exposes 9: it drops the redundant `get_goal`/`set_goal` aliases) |
| Provider/backend quirks | Strict-template backends require the goal block to merge into the primary `system` message; covered by regression tests |
| OpenCode 2 | Verified against 2.0.16, 2.0.26 and 2.2.2: plugin load, `/goal`, native agents, Plan holds, restricted independent completion auditing, foreign-verifier rejection, and safe reload recovery. On 2.2.1+ the plugin replaces the built-in `/goal` unless `commandName` is changed. See the [OpenCode 2 section](docs/compatibility.md#opencode-2) |

See the [compatibility policy](docs/compatibility.md) for the supported public
surface and versioning expectations.

### OpenCode version compatibility

Tested against real OpenCode 1.17.15 and 1.18.25 processes with live provider credentials and no mocked plugin hooks. State, ledger entries, and workspace files were checked independently of terminal or model prose:

| OpenCode Version | Provider Tested | `/goal status` | Auto-continue | Evidence-gated completion | Historical custom-command presentation (v0.6.6) |
|---|---|---|---|---|---|
| 1.17.15 | opencode (`deepseek-v4-flash-free`) | ✅ Canonical tool | ✅ Checkpoint + idle continuation | ✅ Structured `goal_complete` claim | ⚠️ Command text routed to model; mutation guard verified |
| 1.17.15 | opencode-go (`qwen3.7-plus`) | ✅ | ✅ | ✅ Self-corrected after one rejection (bare `[goal:complete]` with no evidence), then completed cleanly | ⚠️ Not displayed |
| 1.17.15 | opencode-go (`glm-5.2`) | ✅ | ✅ | ✅ Clean `[goal:evidence]` + `[goal:complete]` on the first attempt | ⚠️ Not displayed |
| 1.17.15 | deepseek (`deepseek-chat`) | ✅ | ✅ | ✅ Clean `[goal:evidence]` + `[goal:complete]` on the first attempt; also verified end-to-end via the [demo](demo/) — autonomously fixed a real bug and reported evidence-backed completion | ⚠️ Not displayed |
| 1.18.25 | opencode (`nemotron-3.5-lightning-free`) | ✅ | ✅ Held correctly under the Plan agent (`stopped: true`, zero auto-continues) | ✅ Clean `[goal:evidence]` + `[goal:complete]` | ⚠️ Not displayed; command text routed to model |
| 1.18.29 | deterministic localhost OpenAI-compatible fixture (no live provider) | ✅ Control turn routed; all 11 tools in every request | ✅ Idle continuation → completion; blocker paused with its reason | ✅ `[goal:evidence]` + `[goal:complete]` archived | ⚠️ Not displayed; command text routed to model |

`/goal status` and auto-continue are graded on **state correctness** (verified directly against persisted state: correct limits, turn/stop accounting, completion state, and file effects), not on terminal rendering. The `deepseek-v4-flash-free` canary suite additionally covers pause/resume across processes, blocker/restart, hard-process recovery, real host compaction, and stale-history clear enforcement. See [`docs/providers.md`](docs/providers.md) for the complete lifecycle matrix and session evidence.

**Note:** The table records the v0.6.6 live-provider matrix. In that release, OpenCode 1.17.15 retained the original command-parts array, so assigning a new `output.parts` array did not replace the raw command argument sent to the model. The current implementation mutates that retained array in place, making the plugin-generated command result the prompt for the turn. OpenCode custom commands still run through the model rather than rendering hook output directly, so the visible response may summarize or paraphrase the result (see [Limitations](#limitations)). Re-test against the exact OpenCode build and provider/backend stack you rely on for unattended work, and see [`docs/providers.md`](docs/providers.md) for the full historical model matrix.

The 1.18.29 row comes from a deterministic-provider canary against a real `opencode serve` process, graded on persisted state. That canary also reproduced the two defects fixed in 0.10.0 (a first-command Plan goal not being held; a stale running title after completion) on 1.18.25 and 1.18.29 alike.

Separately, the lifecycle-feedback implementation included in v0.7.0 passed a real OpenCode 1.18.11 host canary covering create, status, pause, resume, edit, and default lifecycle logging with a deterministic localhost provider. That canary validates host integration, not another live-provider compatibility row.

## Install

OpenCode installs npm plugins itself from your config, so there is nothing to `npm install`. Add the plugin **with a pinned version** to `opencode.json` (the user config at `~/.config/opencode/opencode.json`, or a project-local `opencode.json`):

**OpenCode 2** — the plugin registers its own command, so no `command` entry is needed:

```json
{
  "plugins": ["opencode-goal-plugin@0.11.4"]
}
```

**OpenCode 1** — the same plugin also needs its `goal` command declared in config:

```json
{
  "plugin": ["opencode-goal-plugin@0.11.4"],
  "command": {
    "goal": {
      "description": "Set a session-scoped goal and auto-continue until complete.",
      "template": "$ARGUMENTS",
      "agent": "build"
    }
  }
}
```

A V1 config keeps working on OpenCode 2 (the `plugin` key is normalized to `plugins`), but its `command.goal` entry is registered *after* plugin commands on V2 and would shadow the plugin handler — remove it. The plugin detects the conflict, re-asserts its own registration, and logs a warning if a foreign definition still owns the name.

Or let the CLI add the plugin entry for you:

```sh
opencode plugin add opencode-goal-plugin@0.11.4        # OpenCode 2
opencode plugin opencode-goal-plugin@0.11.4 --global   # OpenCode 1; add the `goal` command entry yourself
```

Restart OpenCode after editing the config. To pass options, use the form for your OpenCode version under [Plugin-level defaults](#plugin-level-defaults); both pin the version the same way.

### Running alongside the built-in `/goal`

OpenCode 2.2.1 and later ship a built-in `/goal`. With default options this plugin takes over `/goal` and the built-in command does not run. To keep both, set the plugin's [`commandName`](#plugin-level-defaults) (for example `"objective"`) and use one of them per session; each keeps its own state. The tested combinations are in [docs/compatibility.md](docs/compatibility.md#built-in-goal-on-opencode-221-and-later).

### Moving to the built-in `/goal`

Finish or clear your goals first: the built-in cannot read this plugin's saved state. Then remove the plugin entry from `opencode.json` and restart OpenCode. The two commands look alike but behave differently. This is what OpenCode 2.2.2's source shows:

| | This plugin | Built-in `/goal` |
|---|---|---|
| Control words | `status`, `history`, `pause`, `resume`, `clear`, `stop`, `edit`, `add`, `list`, `focus`, `sequence` | `pause`, `resume`, `clear` only |
| `/goal status`, `/goal stop`, `/goal edit x` and so on | Work as control words | Each becomes a **new goal** with those words as its objective and replaces the current one |
| Limits | Turns, time, tokens and cost, set per goal or in config | Fixed: 50 rounds, 3 rounds without progress, 30 minutes waiting on background work |
| Flags such as `--max-turns` | Read as limits | Read as part of the objective |
| Checking that it is done | The agent states what it checked; a separate verifier is optional | A model reviews the conversation every round |

### Upgrading

For **0.11.4**, use the config for your OpenCode version above and restart OpenCode. When moving from OpenCode 1 to 2, remove the legacy `command.goal` entry so the plugin owns `/goal`. Upgrade every process sharing the same goal state before resuming work; recovered active goals load paused and require `/goal resume`.

OpenCode 2 support, and fixes for Plan activation, stale completion approvals after objective edits, invalid completion evidence, and persistence on filesystems with capped timestamps or unsupported hard links, arrived in 0.11.0; later 0.11.x releases are fixes only. See the [changelog](CHANGELOG.md) for each release.

**Pin the version.** OpenCode 1 resolves an unpinned `"opencode-goal-plugin"` entry to `@latest` exactly once, installs it under its package cache (`~/.cache/opencode/packages/opencode-goal-plugin@latest/` by default; `opencode debug paths` prints the cache root), and never re-resolves `latest` while that directory exists. An unpinned entry therefore stays on whichever version was first installed, indefinitely, and new releases on npm are never picked up — a bug fixed months ago can still be running locally. OpenCode 2 also keeps a bare `"opencode-goal-plugin"` on the first version it installed (under `~/.cache/opencode/npm/opencode-goal-plugin@latest/`) until you run `opencode plugin update`; newer releases such as 2.6.7 do update an entry written as `@latest`.

To upgrade, bump the pin (for example to `opencode-goal-plugin@0.11.4`) and restart OpenCode; every pinned version gets its own cache directory. If you kept an unpinned entry, run `opencode plugin update` on OpenCode 2, or delete the `opencode-goal-plugin*` directories under the cache `packages/` folder on OpenCode 1, then restart. `npx opencode-goal-plugin` runs the bundled verification script, which warns when the cached copy lags the package.

## Usage

Set a goal:

```
/goal fix the failing tests and verify the suite passes
```

Override limits for a single goal:

```
/goal fix the failing tests --max-turns 20 --max-minutes 30 --max-tokens 400000 --max-cost 5
```

Add success criteria, constraints / non-goals, and a mode:

```
/goal ship the release --success "tests pass and changelog updated" --constraints "do not touch the public API" --mode ordered
```

`--success` (alias `--success-criteria`) and `--constraints` (alias `--non-goals`) take quoted text and are injected alongside the objective so the assistant keeps them in view. `--mode` is `normal` (default) or `ordered`; `ordered` tells the assistant to preserve step order inside one objective. To queue distinct objectives that auto-promote one at a time, use `/goal sequence`. Multi-word values must be quoted.

Flags accept either `--flag value` or `--flag=value`. If a flag is unknown, missing a value, given a non-positive integer, or (for `--mode`) an unrecognized mode, the plugin rejects the command with a helpful error instead of silently folding the bad flag into the goal text.

To include literal command-line options in an objective, wrap them in a Markdown fenced code span. Double-dash tokens inside the fence are objective text and are not parsed as goal flags:

````text
/goal run ```pytest --maxfail=1 --disable-warnings``` and fix every failure
````

Multiline fences work as well. The backticks are removed from the stored objective, and a fence is never consumed as a flag's value.

Check status:

```
/goal status
```

`/goal status` keeps its existing `Active goal:` heading and adds an explicit `State:` line: `active` while the goal can continue, `blocked` when the assistant recorded a concrete blocker, and `paused` for other retained stops such as user intervention, a safety limit, or an audit rejection. A `Completion audit:` line distinguishes the always-on evidence gate from an optional built-in independent verifier or custom completion auditor.

View lifecycle history and the latest checkpoint:

```
/goal history
```

Resume a paused or stopped goal:

```
/goal resume
```

Edit the active goal's objective without losing its budget or history:

```
/goal edit fix the failing tests and also update the docs
```

`/goal edit <new objective>` revises the goal in place: the turn, token, and time budget plus the lifecycle history are preserved, and any pause/blocked state is cleared so the revised goal can continue. A goal that already hit a hard limit will re-pause on the next idle — run `/goal resume` for a fresh budget window.

Pause without clearing the active goal:

```
/goal pause
```

Clear all live goals in the current session and discard their saved status:

```
/goal clear
```

`/goal stop`, `/goal off`, `/goal reset`, `/goal none`, and `/goal cancel` are aliases for `/goal clear`.

Control words work in any case and with a filler word after them, so `/goal Resume` and `/goal pause now` do what they say. Anything longer is an objective: `/goal stop the memory leak` sets a goal.

### Session forks and child sessions

Goals are scoped to the session where they were created. A child session or a
fork does not automatically inherit its parent's active goal; set a goal in the
new session when you want it to continue independently.

This isolation is intentional. OpenCode currently includes `parentID` for
ordinary child sessions but does not expose the source session in the
`session.created` event for forks. Inferring ancestry from a mutable title such
as `(fork #1)` could attach a goal to the wrong session. Automatic inheritance
can be added once the host exposes an explicit fork relationship.

### Multiple goals

A session can hold more than one goal. `/goal <condition>` replaces the focused goal, while `/goal add <condition>` keeps the current goal (backgrounding it) and focuses a new one. Only the **focused** goal is auto-continued; backgrounded goals are paused until you focus them.

```
/goal add write the migration guide
/goal list
/goal focus 1
```

`/goal list` shows numbered live goals (focused and backgrounded) plus achieved goals retained in the per-session archive. Each live entry includes its explicit `active`, `paused`, or `blocked` state; a stopped focused goal keeps its bounded stop or blocker reason visible. `/goal clear` intentionally removes live goals and saved status from these views; its terminal ledger entries remain available for crash-safe recovery decisions. `/goal focus <number>` switches the active goal, backgrounding the previous one. Focus is tracked per session and survives a restart.

#### Ordered sequences

`/goal sequence` sets up a strict execution queue: separate objectives with `;` or newlines, and the plugin runs them one at a time, focusing the next as soon as the current one completes.

```
/goal sequence build the parser; write the tests; ship the release
```

A sequence does not take flags such as `--max-cost`; each goal in it uses the configured limits. The first goal is focused and the rest are queued. `/goal list` marks the session as ordered. Auto-promotion stops when the sequence is exhausted; `/goal clear` ends the sequence.

## Examples

Copy-pasteable goals for common workflows:

```
/goal "fix the failing tests" --max-turns 10
/goal "refactor auth to use new API" --max-minutes 30
/goal "audit for security issues" --max-turns 3
/goal "migrate class components to functional" --max-minutes 60 --max-tokens 400000
```

With success criteria, constraints, and a token budget shorthand:

```
/goal "ship the release" --success "tests pass and changelog updated" --constraints "do not touch the public API" --budget 150k
```

An ordered sequence, run as a strict pipeline:

```
/goal sequence build the parser; write the tests; ship the release
```

## How it works

1. When you set a goal, the plugin stores it in per-session state and replaces the custom-command turn with a plugin-generated work instruction containing that objective. Through `experimental.chat.system.transform` it also reinforces the active goal in the system prompt; command correctness does not rely on that experimental hook.
2. Each time the session goes idle, the plugin sends a continuation prompt containing the remaining budget and completion audit while the original goal remains in conversation history. Continuations retain the agent, provider/model, and variant that initiated the goal. Before sending after a cooldown, the plugin re-checks that the session is still idle and no human message, newer assistant turn, Plan-agent switch, rejected permission, abort, or provider error has superseded the request.
3. The plugin stops auto-continuing when the assistant ends a response with a substantiated `[goal:complete]` or `[goal:blocked]`, or when a safety limit is reached. A `[goal:complete]` is only honored when it is preceded by a `[goal:evidence]` line; a `[goal:blocked]` is only honored when a concrete blocker is stated. Unsubstantiated claims are rejected and the plugin re-prompts for the missing evidence or blocker.
4. If OpenCode compacts the session, the plugin injects a deterministic summary into the compaction context so the goal survives the compaction and the assistant keeps the thread. The summary — objective, status, budget usage, recent checkpoints, and recent lifecycle events — is reconstructed from the plugin's persisted goal record rather than from chat memory, so it is stable and reproducible. While a goal is active, the plugin also disables OpenCode's generic post-compaction auto-continue so it does not race the plugin's own continuation.
5. If you send a message of your own while the goal is running, the plugin treats it as the latest instruction, pauses auto-continue, and asks OpenCode to abort an already accepted continuation so it does not talk over you. The plugin's own continuation prompts are ignored for this check (they are not "your" messages). A durable claim on the source assistant turn also prevents different idle event IDs from sending the same continuation twice. Run `/goal resume` to hand control back to the goal loop.

## Completion markers

The plugin stops when it sees one of these at the end of an assistant response:

```
[goal:evidence] ran npm test (83 passing), verified the build output
[goal:complete]
```
```
The deploy step needs a production API token I don't have.
[goal:blocked]
```

`[goal:complete]` — goal is satisfied. It is **only honored when the immediately adjacent evidence line begins with `[goal:evidence]` and contains a non-empty summary** of what was verified (commands run and their results, files checked). The historical two-line form (`[goal:evidence]`, then one evidence line) is also accepted. A stale or non-adjacent evidence marker is rejected. The accepted evidence is shown in `/goal status` after completion.
`[goal:blocked]` — the assistant needs input from you. The line immediately before the marker must explain the specific blocker; `/goal status` shows it while the goal remains in memory. A `[goal:blocked]` with no concrete blocker is rejected and the plugin keeps working.

Markers must appear on their own final line. The bracketed form is canonical, but the plugin also accepts bare `goal:complete`, `goal:blocked`, and `goal:evidence` lines because some models omit brackets. Natural-language phrases like "goal complete" are intentionally ignored.

## Safety limits

| Limit | Default |
|---|---|
| Auto-continue turns | 10 |
| Max duration | 15 minutes |
| Context tokens | 200,000 |
| API cost (USD) | off — set `maxCostUsd` or `--max-cost` |
| Min delay between continues | 1.5 seconds |
| No-progress pause | < 50 output tokens on a stalled turn (after a 2-turn grace window) |
| Budget wrap-up threshold | 80% of context token budget |
| Auto-continue failure pause | 3 consecutive prompt failures |

**Effective turn count.** Each LLM turn on a real task typically takes 30–90 seconds. The default 10 auto-continues is normally the binding brake before the 15-minute window; raise `--max-turns` and/or `--max-minutes` deliberately for longer work.

**Token budget.** The plugin tracks the session's peak context window size: the host-reported `total` for each assistant message, or `input + output + reasoning` plus cache reads and writes when no total is reported, keeping the largest value seen during the goal. This matches the token count that OpenCode displays, so the numbers should be consistent. When the context window reaches `budgetWrapupRatio` (80% by default) of the `--max-tokens` limit, the plugin sends a wrap-up prompt and pauses the goal, so with the defaults a goal stops at 160,000 tokens, not 200,000. In high-context sessions (large codebases, long conversation history), the context can grow quickly — treat the budget as a safety brake.

**Cost budget.** `maxCostUsd` (or `--max-cost 5` per goal) pauses the goal once the cumulative cost OpenCode reports for the session's assistant messages reaches the cap, with the same wrap-up prompt as the other limits; `/goal status` shows `Cost budget: $spent/$cap` and the continuation prompt carries `cost_remaining_usd`. Enforcement depends on the provider reporting cost: an unknown cost never trips the cap. `/goal resume` opens a fresh budget window.

**Limits are checked between turns.** The plugin acts when the session goes idle, so it cannot interrupt a turn that is already running. One long turn can go past the time or cost limit by any amount. What subagents and the completion verifier spend in their own sessions is not counted. For a hard spending limit, set one with your model provider as well.

**No-progress heuristic.** A low-output turn does not pause immediately anymore. The plugin pauses only after `noProgressTurnsBeforePause` consecutive *stalled* low-output turns — repeated turns with very little output and no meaningful change in the latest assistant checkpoint.

**No-tool-call heuristic.** Complementing the no-progress check, the plugin also watches for continuation turns that produce no tool calls at all (a "talk only" turn). Repeated talk-only turns usually mean the assistant is chatting to itself rather than doing work, so after `noToolCallTurnsBeforePause` consecutive tool-free continuation turns the plugin pauses. A turn that uses any tool (or delegates a subtask) resets the counter.

**Wrap-up vs. hard stop.** When a limit is reached, the plugin sends one final prompt asking the assistant to summarize what is done, what remains, and the next concrete step — rather than stopping silently. A completion or blocker reported in that turn is recorded like any other. Use `/goal resume` to continue after any stop, including limit stops and no-progress pauses. The agent cannot do this for you after a limit stop; see [Agent tools](#agent-tools).

Goal state is persisted by default to a **project-local** namespace rooted at `.opencode/goals/state.json` relative to the working directory, so goals follow the project rather than your home directory. Each OpenCode session gets a separate hashed shard at `<stateFilePath>.sessions/<sha256(sessionID)>/state.json`, allowing unrelated sessions in the same project to run concurrently. The state is local and is not synchronized across machines. You may want to add `.opencode/goals/` to your `.gitignore`.

The state-file location is resolved with this precedence:

1. the `stateFilePath` plugin option, if set;
2. the `OPENCODE_GOAL_STATE_PATH` environment variable, if set;
3. the project-local default `<cwd>/.opencode/goals/state.json`.

When a project has no shard namespace yet, the plugin migrates all sessions from older locations on first session access: the legacy `~/.opencode-goal-plugin/state.json` and the XDG path `${XDG_STATE_HOME:-~/.local/state}/opencode-goal-plugin/state.json`. Migration is exclusively claimed; after every session shard is written, the source files are retired to timestamped `.migrated…` backups so another project cannot import the same private goal state. An explicit `stateFilePath` or `OPENCODE_GOAL_STATE_PATH` is used as the shard namespace root and has no migration fallback.

The state directory is created with owner-only permissions, and the JSON state file is written as `0600` because it may contain goal text, assistant checkpoints, and workflow history.

Alongside each session shard the plugin keeps an **append-only lifecycle ledger** (`<shard>/state.json.ledger.jsonl`, also `0600`). Every lifecycle event — set, edit, auto-continue, pause, resume, blocked, completed, limit — is appended as one JSON line. Because the in-memory history is capped, the ledger is the durable record: if a session state file is missing or corrupted, the plugin reconstructs still-active (non-completed) goals from that session's ledger on startup and reloads them in the paused recovery state. Terminal events (complete/blocked) are written to the ledger *before* the state write, so a goal's terminal outcome survives even if that write fails (**fail-closed**); such a failure is logged at error level.

Recovered active goals are loaded in a **paused** state with a recovery note, so unattended auto-continue does not resume blindly after a restart. Set `"persistState": false` to keep purely in-memory behavior (this also disables the ledger).

Only one OpenCode process may own a given session shard at a time. If the same session is opened in a second process, that process enters **passive goal mode** instead of failing the whole session: ordinary chat and unrelated tools continue to work, but `/goal` commands and goal tools report that another process owns the workflow. Canonical goal tools return the stable envelope code `error: "session_owned_elsewhere"`. The passive process does not read, mutate, persist, or auto-continue that session's goal state. After the owner exits, retry an explicit goal command or goal tool; the process will acquire the shard and load any recovered active goal paused. To work concurrently without waiting, create a new session with `opencode --continue --fork` (or `opencode --session <id> --fork`).

On OpenCode 2, same-process reloads for a location wait for the previous plugin instance to finish disposal before starting its replacement. This releases the old instance's claims and lets the replacement recover active work paused. A quiet live owner remains authoritative; claims are never reclaimed merely because time has passed.

Known lease capability failures also enter passive goal mode: unsupported hard links (including `ENOSYS`), unsafe lease paths, or a filesystem that cannot preserve the guard timestamp. Goal tools return `error: "persistence_unavailable"` with repair guidance, rather than reporting another owner. Ordinary chat continues, but goal state is not loaded, changed, or auto-continued while passive. Close processes using the session before repairing the paths or moving persistence to a compatible filesystem, then explicitly retry a goal command or tool.

Any other error while opening a session's storage is handled the same way: a read-only project, a full disk, or an `.opencode` directory that is a symbolic link (which the plugin refuses for the default project path). The session's goal controls report `persistence_unavailable` with the error code, OpenCode's log records the path and the full error once, and ordinary chat and tools keep working. Point `stateFilePath` at a writable location outside the project, or set `"persistState": false`, if the project directory has to stay that way.

Lease ownership uses immutable per-process claim files so a delayed stale-lock cleanup or duplicate release cannot delete a newer owner's lease. The plugin publishes a complete regular-file compatibility guard atomically at `<shard>/state.json.lock`, then elects the current owner from claims in the sibling `<shard>/state.json.lock.claims-v2/` directory. That no-replace publication makes startup safe against older releases: either the older lock directory wins and the current plugin stays passive, or the guard file wins and the older release cannot reclaim it. Automatic ownership handoff requires the current release. Legacy, incomplete, tampered, or unsupported lease layouts fail closed instead of being rewritten online; filesystems must support regular-file hard links and preserve the guard's future timestamp. New guards use January 1, 2038, within signed 32-bit timestamp limits; existing 2100 guards are accepted without rewriting. Guards within 30 seconds of their timestamp or already expired fail closed. Upgrade all processes sharing a session: earlier v2 releases may treat a new 2038 guard as incomplete and stay passive. After confirming that every process using the session is closed and upgraded, either fork or remove only the affected shard's adjacent `.lock` file or legacy directory **and** `.lock.claims-v2` directory; keep its state and ledger.

`/goal resume` continues the same objective with a fresh local budget window. This lets you continue after pause, blocker, no-progress pause, rate-limit failures, or a limit stop without retyping the objective.

### Per-goal flags

Override any limit for a single goal:

| Flag | Controls |
|---|---|
| `--max-turns <n>` | Auto-continue turn limit |
| `--max-minutes <n>` | Duration limit in minutes |
| `--max-duration-ms <n>` | Duration limit in milliseconds |
| `--max-tokens <n>` | Context token limit |
| `--budget <n>` | Context token limit shorthand; accepts a `k`/`m` suffix (e.g. `100k`, `1.5m`) |
| `--cooldown-ms <n>` | Minimum delay between continues |
| `--no-progress-threshold <n>` | Output token floor before pausing |
| `--no-progress-turns <n>` | Consecutive stalled low-output turns before pausing |
| `--success <text>` | Success criteria that define when the goal is satisfied (quote multi-word text) |
| `--constraints <text>` | Constraints / non-goals to respect (alias `--non-goals`) |
| `--mode <normal\|ordered>` | Prompt mode for one goal; `ordered` preserves step order inside its objective |
| `--no-tool-turns <n>` | Consecutive tool-free continuation turns before pausing |
| `--max-cost <usd>` | API cost cap in USD (see [Cost budget](#safety-limits)) |

Examples:

```sh
/goal fix tests --max-turns 20 --max-tokens 400000
/goal fix tests --max-turns=20 --max-tokens=400000
/goal fix tests --no-progress-threshold 50 --no-progress-turns 2
/goal fix tests --budget 100k
```

### Plugin-level defaults

Pass options when registering the plugin to change the defaults for all goals. OpenCode 1 takes a `[package, options]` pair under `plugin`, shown below. OpenCode 2 takes an object under `plugins` and skips a pair:

```json
{
  "plugins": [
    { "package": "opencode-goal-plugin@0.11.4", "options": { "maxTurns": 10 } }
  ]
}
```

The other examples in this README use the OpenCode 1 form; on OpenCode 2 put the same options in `options`. To combine with the `goal` command, merge this plugin entry into the config shown above, and pin the version as shown in [Install](#install). Leave `stateFilePath` unset unless you need a custom location: setting it, even to the default `.opencode/goals/state.json`, turns off legacy-path migration and the project-boundary check.

```json
{
  "plugin": [
    [
      "opencode-goal-plugin@0.11.4",
      {
        "maxTurns": 10,
        "maxDurationMs": 900000,
        "maxTokens": 200000,
        "minDelayMs": 1500,
        "maxRecentMessages": 50,
        "noProgressTokenThreshold": 50,
        "noProgressTurnsBeforePause": 2,
        "noToolCallTurnsBeforePause": 2,
        "budgetWrapupRatio": 0.8,
        "maxPromptFailures": 3,
        "persistState": true,
        "resultRetentionMs": 604800000,
        "maxStoredResults": 200
      }
    ]
  ]
}
```

Additional plugin-level options:

- `maxCostUsd` — cumulative OpenCode-reported API cost, in US dollars, before a goal pauses (default `0`, disabled). See the cost budget note under [Safety limits](#safety-limits).
- `maxRecentMessages` — how many recent session messages to scan when looking for the latest assistant turn before auto-continuing. Higher values make long, tool-heavy sessions less likely to lose the most recent assistant response.
- `noProgressTurnsBeforePause` — grace window for low-output stalls. The plugin pauses only after this many consecutive stalled low-output turns rather than on the first one.
- `noToolCallTurnsBeforePause` — grace window for tool-free continuation turns. The plugin pauses after this many consecutive continuation turns that produced no tool calls (anti self-chat loop). Default `2`; set the plugin option to `0` for legitimate tool-free writing/research workflows.
- `noInterruptOnUserMessage` — when `true`, a new human message no longer pauses an active goal ("user intervention"); the goal loop keeps running and the message steers the next continuation. Because typing a message no longer stops the loop, `/goal pause` becomes the way to halt it (`/goal stop` is an alias for `/goal clear` and discards the goal). Default `false`, which pauses for `/goal resume` as before.
- `noContinueWhileChildrenActive` — when `true`, auto-continue is deferred while the session has active child sessions (subagents, background tasks): the goal stays running but does not prompt the orchestrator until the children finish. A child counts as active only while the host reports a non-idle status for it, and each deferral is reported in `/goal status` and the lifecycle history so a waiting goal is never mistaken for a hung one. Default `false`. Enabling it adds a `children` and a `status` call to each idle the goal loop evaluates. The gate fails open — continuation proceeds — for hosts that cannot report children/status, for sessions with more concurrent children than the plugin can track, and for children that run goals of their own. Note that the gate relies on the child's own idle event to resume, so a host that never emits one leaves the goal waiting; `/goal status` reports the deferral in that case.
- `warnTurnsRemaining` / `warnDurationMsRemaining` / `warnTokensRemaining` — thresholds at which the auto-continue prompt appends a "limits are near" warning (default `3` turns, `60000` ms, `25000` context tokens). Lower them to warn closer to the limit, or raise them to warn earlier.
- `commandName` — the slash command the plugin owns (default `goal`). Set it to e.g. `objective` to drive the workflow with `/objective` instead of `/goal`; a leading slash is tolerated. On OpenCode 1, register the matching command name in your OpenCode `command` config; on OpenCode 2 the plugin registers the command itself and no config entry is needed (and a legacy entry with the same name is re-asserted so it cannot shadow the handler). User-facing hints (`/goal status`, `/goal resume`, …) follow the configured name.
- `registerCommand` — whether the plugin owns its slash command at all (default `true`). On OpenCode 1 this installs the `command.execute.before` hook; on OpenCode 2 it registers the command through `ctx.command.transform`. Set it to `false` if you only want the auto-continue/persistence behavior driven programmatically.
- `registerTools` — whether the plugin registers the agent-facing goal tools (default `true`). Set to `false` to omit the programmatic tool surface entirely. See [Agent tools](#agent-tools).
- `agentGoalAuthority` — `"full"` (default) or `"status"`. In `"status"` mode the agent tools can report on a goal but cannot replace, edit, or clear one; see [Agent tools](#agent-tools).
- `registerAgents` — whether the config hook adds native `goal` and `goal-verify` agents (default `true`). Existing agents with those names are preserved unchanged; the plugin never changes your default agent.
- `goalAgentName` / `verifierAgentName` — customize the registered native agent names (defaults `goal` and `goal-verify`). The verifier is a hidden subagent with a default-deny tool policy that allows only `read`, `glob`, and `grep`; it can never edit files or run commands. A host may still list extra tools to it: OpenCode 2.2.2 also lists `skill`, although the verifier's rules deny every action they do not explicitly allow.
- `sdkShape` — OpenCode session-client argument shape: `legacy` (the default generated `PluginInput` client using `{ path, body, query }`) or `flat` (clients using `{ sessionID, ... }`). Read-only `messages`/`get` calls may probe the alternate shape after an argument/schema `TypeError`; mutating calls are never replayed, so set this option correctly for embedded clients.
- `persistState` — whether to persist active goals and recent goal results to disk.
- `stateFilePath` — root path for the persisted session-shard namespace. Overrides the default project-local path and the `OPENCODE_GOAL_STATE_PATH` env var. Useful if you want a fixed or ephemeral location. When unset, the default root is `<cwd>/.opencode/goals/state.json`; shards are written below `<stateFilePath>.sessions/` (see the persistence section above).
- `ledgerFilePath` — override the legacy aggregate ledger read during migration. Runtime session shards keep their ledgers next to their state files as `<state.json>.ledger.jsonl`.
- `ledgerMaxBytes` / `ledgerRetentionFiles` — bound the lifecycle ledger to 2 MiB per generation and three rotated generations by default. Set retention to `0` to discard the active ledger when it reaches the size ceiling.
- `resultRetentionMs` — how long a completed goal summary remains available through `/goal status` after the goal leaves active memory.
- `maxStoredResults` — maximum number of completed-goal summaries retained in process memory before the oldest ones are evicted.
- `lifecycleMessages` — announce applied goal-state transitions (default `true`). Set to `false` to disable lifecycle notices without disabling audit messages or persistence.
- `lifecycleMessenger(sessionID, text)` — route lifecycle notices to a custom sink instead of the default structured-log/TUI-toast path.

## Agent tools

In addition to the `/goal` command, the plugin registers the same workflow as callable model tools by default, so the agent can inspect and manage the goal itself. A normal `opencode-goal-plugin` install includes the schema dependency needed for these definitions; no separate OpenCode helper package is required. Disable the tool surface explicitly with `registerTools: false`.

Registered tools:

- `goal_status`, `goal_set`, `goal_pause`, `goal_resume`, `goal_block`, and `goal_complete` are the canonical narrow operations. They return compact versioned JSON envelopes (`ok`, `operation`, error `code`) so agents can branch on the outcome without parsing prose; `goal_status` carries the goal's details as text in `message`.
- `get_goal`, `get_goal_history`, `set_goal`, `update_goal`, and `clear_goal` remain compatibility aliases with their existing text responses. OpenCode 2 does not register `get_goal` or `set_goal`, which duplicate `goal_status` and `goal_set`, so it exposes 9 tools.

**Limits bind the agent.** Agent tools cannot extend a goal's budget. `goal_resume` continues a stopped goal with the turns, time, tokens and cost already used, and is refused once a limit is reached (`limit_reached`) or when you stopped the goal with `/goal pause`, Esc or a rejected permission (`held_by_user`). `goal_set` and `set_goal` work only in a turn that your own message started, and limits passed to them are lowered to the ones you configured. In such a turn the agent can still replace the goal with a new one, which starts its own budget at the configured limits, whatever flags the old goal had; set `agentGoalAuthority: "status"` if only you should start goals. `/goal resume` and `/goal <objective>` are yours and are not restricted.

By default an agent can still rewrite the objective of a running goal with `update_goal`, and a verifier then checks the new objective. To prevent that, set `agentGoalAuthority: "status"`: agents may then complete, block, pause, or resume a goal and create one when none is live, but `goal_set`/`set_goal` refuse to replace an active goal, `update_goal` refuses objective changes, and `clear_goal` refuses to clear — only you, through `/goal`, `/goal add`, `/goal edit`, and `/goal clear`, can change what the goal *is*. The default is `"full"`. `goal_complete` accepts a structured claim: a required non-empty `summary`, plus optional criterion/evidence pairs, checks (`passed`, `failed`, or `not-run`), changed files, and known limitations. Failed checks and empty criterion evidence are rejected before archival; accepted claims are serialized deterministically for the configured completion auditor. The legacy `update_goal` tool retains its string `evidence` field for compatibility.

These operate on the same per-session multi-goal state as the command path: a tool-set goal persists, shows up in `/goal list`, and is driven by the idle auto-continue; completing a goal in an ordered sequence auto-promotes the next.

> Integration note: the tool execute-context shape (`ctx.sessionID`) and Zod argument definitions follow the OpenCode plugin docs. The tool **logic** is unit-tested independently, but live registration should still be confirmed against the exact OpenCode host used in production (see the smoke-test checklist).

## Lifecycle messages

The plugin announces meaningful, applied state transitions such as goal creation, focus changes, pause/resume, recovery, ordered-goal promotion, and clearing. It does not emit a notice for every idle event, checkpoint, or continuation attempt. Messages are bounded and avoid dumping the full objective, evidence, or filesystem paths.

By default, lifecycle notices go to OpenCode's structured log and to a TUI toast when that host capability is available. Provide a `lifecycleMessenger(sessionID, text)` plugin option to route them elsewhere, or set `lifecycleMessages: false` to disable them. Delivery is advisory: notices do not start an assistant turn or make any extra model call, and a log, toast, or custom-messenger failure does not undo the recorded state transition.

Lifecycle notices and audit messages are separate controls. Lifecycle notices describe applied goal state; audit messages describe completion/block validation. When `auditMessages` is `true`, its audit-result message is the sole completion/block announcement. When `auditMessages` is `false` and `lifecycleMessages` is `true`, the lifecycle channel emits one terminal fallback instead. Other transitions follow `lifecycleMessages`; disabling one control does not disable the other.

## Audit messages

When the assistant marks a goal complete or blocked, the plugin announces the audit instead of doing it silently: an audit-start message ("Auditing goal completion…") and an audit-result message ("completion accepted (…) — goal archived" / "paused as blocked — …"). Both say whether an auditor checked the completion or only the presence of evidence text, and `/goal status` keeps that as a `Verification:` line after completion. By default these are written to OpenCode's structured log and shown as a TUI toast when that client capability is available. Provide an `auditMessenger(sessionID, text)` plugin option to route them elsewhere, or set `auditMessages: false` to disable them. The audit-result message owns the terminal completion/block announcement while `auditMessages` is enabled, so the lifecycle channel does not duplicate it.

Audit messages are visibility only; enabling them does not turn on the independent completion auditor. The evidence gate always applies. Independent verification is enabled only with `completionAudit: true` or a custom `auditor`.

## Completion auditor (optional)

Every `[goal:complete]` claim must first pass the local evidence gate described above. By default, that evidence gate is the only verifier. You can additionally require an independent audit before a goal is archived:

- `completionAudit: true` — the plugin spawns an independent OpenCode child session to verify the completion against the goal and workspace. The auditor replies with `[audit:approved]` or `[audit:rejected]` (with a reason).
- `auditor: async ({ goal, sessionID, latestText }) => ({ approved, reason })` — supply your own auditor function (takes precedence over `completionAudit`).

On **approval** the goal is archived as achieved. On **rejection** the goal is *not* archived — it is paused with stop reason `audit rejected` and the reason in its status, so you can address the gap and `/goal resume`. The built-in and custom auditors fail closed by default. The audit is off unless one of these options is set.

Turn the built-in verifier on in `opencode.json`. On OpenCode 2:

```json
{
  "plugins": [
    { "package": "opencode-goal-plugin@0.11.4", "options": { "completionAudit": true } }
  ]
}
```

On OpenCode 1, use `"plugin": [["opencode-goal-plugin@0.11.4", { "completionAudit": true }]]` and keep the `command.goal` entry.

**What the verifier can and cannot check.** It reads and searches the workspace itself. It cannot run commands, so a claim such as "the tests pass" is only as good as what the files show.

On OpenCode 2 the verifier refuses to run, and the goal stays open, if your global `permission` config contains an `allow` or `ask` rule. OpenCode adds those rules to every agent, the verifier included, so the plugin can no longer be sure that it only reads. Put such rules on the agents that need them instead, or leave `completionAudit` off.

Pass `auditorOptions` to tune the built-in auditor. Embedders can also pass it in code:

```js
await GoalPlugin(
  { client },
  {
    completionAudit: true,
    auditorOptions: {
      timeoutMs: 60_000,  // default 120 000 ms; set lower for faster CI feedback
      failurePolicy: "reject",
    },
  },
)
```

`timeoutMs` caps how long the built-in child-session auditor waits for a verdict. `failurePolicy` defaults to `reject`: an unavailable API, missing child-session ID, provider error, or timeout rejects the audit and pauses the goal for review. Set it to `approve` only as an explicit compatibility escape hatch; an actual negative or malformed verifier verdict still rejects. `auditorOptions` is ignored when a custom `auditor` function is supplied.

## Status indicator

Unattended runs are easier to trust when you can see the goal is still alive. Set `sessionTitleStatus: true` and the plugin mirrors live goal status into the OpenCode session title, which the TUI renders persistently:

```
▶ ship the release · 3/10 · 2m · 45k/200k
```

Status icon, objective, auto-continues used / limit, elapsed time, and context tokens / budget. The icon distinguishes running (`▶`), paused (`⏸`), and blocked (`⛔`) — blocked outranks paused because it needs you, not just a resume. A paused goal freezes its elapsed clock rather than running on. When the goal completes, the title switches to `✅ ship the release · 3 turns · 2m · 45k` so a finished run is never mistaken for a running one; `/goal clear` restores your original title.

```json
{
  "plugin": [
    ["opencode-goal-plugin@0.11.4", { "sessionTitleStatus": true }]
  ]
}
```

The option is **off by default** because it overwrites a user-visible field. When enabled, the session's original title is captured before the first overwrite and restored by `/goal clear`. A render identical to the last one skips the API call, so `/goal status` and other read-only commands cost nothing. Title updates are cosmetic: a failure is logged at debug level and never interrupts the goal loop.

The indicator refreshes on goal commands and on idle, compaction, and interruption events — **not** on the `message.updated` events that stream during an assistant turn. Streaming refreshes would put an API round-trip in the response path for a cosmetic update, and idle is the cadence a human actually reads the indicator at.

The captured original title lives in memory only, so a hard process kill leaves the last status line on the session. The plugin recognizes its own status lines and will not mistake one for your title, so `/goal clear` after a restart leaves the host's title alone rather than restoring stale goal status — but it cannot recover the title the session had before the goal started. Rename the session if you want it back.

This needs no TUI plugin entrypoint, no `@opentui` dependencies, and no build step.

## Plan-mode safety

A planning-only agent is never driven into execution by the goal loop. OpenCode's built-in `plan` agent is restricted by default:

- A goal set while `plan` is active is **recorded but held**, with stop reason `plan agent active`. The objective and its budget survive, so nothing is lost — the goal simply does not start.
- The routed confirmation text for a held goal **omits the "start working" instruction** and is sent as a read-only control turn. This matters because command text reaches the model as a normal turn on current OpenCode builds (see [Limitations](#limitations)).
- Auto-continue stays suppressed on **every idle** while a restricted agent is active, so switching into `plan` mid-goal pauses the loop.
- Continuations retain the agent that started the goal, so the loop cannot drift into a different agent.

The active agent is read from the execution context the host reports for its turns. On OpenCode 1, `command.execute.before` runs before any `chat.message`/`chat.params` for the turn and its session record carries no agent, so for the first command in a session the agent is unknown at creation time. The plugin therefore re-checks when the routed turn reaches `chat.message`, which does carry the agent, and holds the goal there — rewriting the turn into a read-only control turn and blocking tools for it — before the model is told to start. On OpenCode 2 the session record does carry the selected agent, so the session-record fallback resolves it for the first command as well.

**Command configuration matters (OpenCode 1).** OpenCode runs a custom command under the agent named in its config (`command.goal.agent`) and only falls back to the agent selected in the session when the command sets none. With the install snippet's `"agent": "build"`, the `/goal` turn itself always executes as `build`, so a hold can only come from a *previously* reported planning-only agent (the case verified in the TUI, where you switched to Plan and then typed `/goal`). To have Plan mode hold a goal even on a session's very first turn, omit `agent` from the `goal` command config so the command runs under the selected agent. On OpenCode 2 the plugin owns the command, so it runs under the session's selected agent and this trade-off does not apply.

**What this does and does not prevent.** The restriction stops the *goal loop*: a held goal sends zero auto-continues, so no unattended work happens. It cannot stop a model from acting on the single routed command turn, because OpenCode's `command.execute.before` does not fully intercept command text (see [Limitations](#limitations)). A held goal's routed text explicitly tells the model not to begin work and is sent as a read-only control turn, but a non-compliant model may still act on that one turn. Verified against OpenCode 1.18.25: a goal set under Plan records `stopped: true`, `stopReason: plan agent active`, and `turnCount: 0`.

Run `/goal resume` after switching back to an executing agent to start the work.

| Option | Default | Controls |
|---|---|---|
| `restrictedAgents` | `["plan"]` | Agent names treated as planning-only (case-insensitive). Pass `[]` to release the restriction. |
| `allowGoalExecutionFromPlan` | `false` | Set `true` to allow goal creation and auto-continue while a restricted agent is active. |

```json
{
  "plugin": [
    ["opencode-goal-plugin@0.11.4", { "restrictedAgents": ["plan", "review"] }]
  ]
}
```

The restriction being on by default is pinned by the mutation contract: hardcoding `allowGoalExecutionFromPlan` to `true` fails the suite.

## Prompt safety

Wherever the plugin repeats the goal to a model (system prompt, compaction summary, verifier), the text is wrapped in `<goal_objective>` tags and labeled as user-provided task data. In the turn that `/goal` itself starts, it appears as plain text. In all of these places, tags that imitate the plugin's own prompt framing are neutralized. The assistant is told that the goal is a task description and does not override system, developer, tool, or repository instructions.

## Limitations

The assistant still signals candidate outcomes with `[goal:complete]` or `[goal:blocked]`. Completion can additionally be checked by a custom `auditor` callback or the built-in child-session auditor before the goal becomes terminal. Marker quality therefore remains model-dependent when auditing is disabled, and audit quality depends on the configured verifier model and evidence available in the session. The built-in verifier performs static inspection with `read`, `glob`, and `grep`; it cannot execute shell commands.

OpenCode custom commands are prompts, not direct plugin-rendered TUI responses. On OpenCode 1, after `command.execute.before` runs, OpenCode sends its retained command-parts array through a normal model turn; the plugin mutates that array in place so the model receives the deterministic plugin-generated result instead of the raw `/goal` argument. On OpenCode 2 there is no interception hook, so the plugin registers the command itself and submits that same generated result as the prompt for the turn. Either way the model still produces the visible response and may summarize or paraphrase that result.

Objective-bearing commands preserve file attachments. OpenCode may expand those files into synthetic Read/MCP text and file parts before `chat.message`; the plugin accepts that expansion only when it matches the one-shot command correlation, retained-file count, and generated message/session identity. Other mixed text is treated as a new human instruction and pauses an active loop. If OpenCode reports an attachment-read error during that expansion, the goal pauses with `attachment resolution error` while retaining the correct command provenance.

For `/goal status`, `/goal history`, `/goal list`, `/goal pause`, and `/goal clear` (including aliases), the rewritten user turn carries an escaped control-result envelope with direct instructions to report the supplied data without treating it as new work. `tool.execute.before` rejects every tool call for that reporting turn, and the parent-correlated assistant response is excluded from checkpoint, completion, blocker, and stall analysis. These protections do not depend on the model following the reporting instruction.

The plugin also registers `experimental.chat.system.transform` as defense in depth. Up to 0.11.4 its output never reached the model on OpenCode 1, because the plugin replaced the host's system array instead of editing it. The command-control protections above are deliberately self-contained and do not depend on it. Other OpenCode plugin hooks may change between versions.

On OpenCode 2.0.16, independent completion auditing leaves its verifier child sessions retained: the host's plugin API does not expose session removal. On 2.0.26 and later, the host exposes `session.remove` and the child is deleted after its verdict. The verifier remains restricted to read-only tools, and the parent completes only after its verdict. See [OpenCode 2 compatibility](docs/compatibility.md#opencode-2) for the tested host behavior.

Distinct OpenCode sessions may own shards under the same `stateFilePath` concurrently. A second process using the same session shard remains usable in passive goal mode, but goal commands and tools are denied until it can acquire that shard. The passive process never falls back to an unpersisted copy of the same goal workflow, which avoids divergent state and last-writer-wins data loss. Use the owner, wait and retry an explicit goal control after it exits, or fork to a new session. A no-replace compatibility guard prevents an older release and the current release from both acquiring during startup; current immutable claims protect takeover and release among upgraded processes. Older processes cannot take over a guarded shard, so all processes participating in automatic same-session handoff must run the current release.

## Diagnostics and recovery

Start with `/goal status`, then `/goal history`. Together they show whether a goal is active, its stop reason and budget usage, and the recent lifecycle/checkpoint trail without exposing the entire on-disk ledger to the model.

If a goal does not continue:

1. Check for a deliberate pause: user intervention, a hard limit, repeated tool-free/no-progress turns, prompt failures, or a rejected completion audit all stop unattended work by design.
2. Run `/goal resume` only after resolving the reported reason. Resume creates a fresh local budget window; it does not erase the objective or history.
3. If a goal control reports that another process owns the session, close that owner and retry the control, or fork to a new session. If it instead reports an older, incomplete, tampered, or unsupported lease, close every process that could own the session and upgrade them first; if the report persists, remove only the affected shard's adjacent `.lock` file or legacy directory and `.lock.claims-v2` directory, or fork. Keep the state and ledger. Do not point two copies of the same session at different state paths: that creates divergent goal histories.

   After a crash the plugin clears a dead owner's claim by itself when the claim names this computer and that process is gone. It cannot tell in three cases: the computer's or container's hostname has changed since the crash, the old process number now belongs to an unrelated program, or a restarted container gave the OpenCode 1 terminal UI the same number again. The message names the owning process. If you are sure no OpenCode process still has the session open, remove that shard's `.lock` and `.lock.claims-v2`.
4. Check OpenCode's structured logs for persistence, SDK-shape, prompt, or auditor errors.
5. Confirm the configured project directory and state-path precedence described under [Safety limits](#safety-limits). A daemon started elsewhere can otherwise make a manually configured relative path surprising.
6. Run `npx opencode-goal-plugin` to check the installed package and look for an outdated cached copy. In a checkout of this repository, `npm run smoke` and `npm run smoke:packed-host` test registration and packaging, and maintainers can run `npm run release:check` for the complete artifact and quality gate. `npm run benchmark:behavior` exercises completion, false-completion, loop, interruption, compaction, and restart behavior without a provider call.

Do not paste `state.json`, its ledger, or verbose logs into a public issue without reviewing them first: they can contain goal text, assistant checkpoints, blockers, local paths, and command evidence. Prefer the bounded status/history output and redact project-specific content. There is intentionally no broad "dump diagnostics" tool: exposing process-wide session state or persistence paths to the model would add more privacy risk than troubleshooting value.

## Local development

**OpenCode 1** loads the source file directly from config (add the `goal` command entry from [Install](#install) as well):

```json
{
  "plugin": ["file:///absolute/path/to/opencode-goal-plugin/src/goal-plugin.js"]
}
```

**OpenCode 2** rejects a `file:` entry that points at a single file: it logs a warning (`configured plugin path must be a directory`, or `ENOTDIR` for a relative path), loads nothing, and on 2.2.1 and later the built-in `/goal` keeps answering, so the mistake is easy to miss. Load a checkout through the project's auto-loaded plugin directory instead. In the project you are testing in, create `.opencode/plugins/goal.js` containing:

```js
export { default } from "file:///absolute/path/to/opencode-goal-plugin/src/goal-plugin.js"
```

No `plugins` config entry is needed for it. A packed tarball also loads from config on OpenCode 2: run `npm pack` in the checkout, then set `"plugins": ["file:/absolute/path/to/opencode-goal-plugin-0.11.4.tgz"]`.

Either way the checkout needs its `node_modules` (`npm ci`) for the `zod` import to resolve; copying `src/goal-plugin.js` somewhere on its own will fail to load. Put nothing else in `.opencode/plugins/`: OpenCode loads every plugin-like file it finds there. Use the npm package for anything but development.

### Smoke-test checklist

1. Run `npm run smoke` to verify the package export path and `/goal` command hook without a model call.
2. Install or file-load the plugin in a temporary OpenCode config.
3. On OpenCode 1, add a `goal` command with `"template": "$ARGUMENTS"` (OpenCode 2 needs no command entry).
4. Run `/goal status` — should report no active goal.
5. Run `/goal inspect this repo and stop immediately with [goal:blocked] if you need user input`.
6. Verify `/goal status`, `/goal pause`, `/goal resume`, and `/goal clear` behave as expected.
7. If you changed hook payload handling or command behavior, repeat the smoke test against the exact OpenCode version and provider/backend combination you care about.

## Development

```sh
npm test                # run the test suite
npm run test:coverage   # run tests with coverage
npm run type:check      # compile installed-package consumers
npm run test:mutation   # prove critical regressions are detected
npm run smoke           # verify package export + command hook without a model call
npm run smoke:packed-host # install the packed tarball and exercise the host contract
npm run smoke:packed-tools # verify all tools from an installed tarball
npm run benchmark:behavior # deterministic autonomy + token-efficiency scenarios
npm run verify          # verify the installed plugin hook surface
npm run check           # syntax check + tests
npm run pack:check      # verify package contents before publishing
npm run release:check   # run the complete release gate
```

## Contributors

Written and maintained by [William Ricchiuti](https://github.com/william-ricchiuti), with these contributions from other people:

- **Michel Weinachter** ([@datamoc](https://github.com/datamoc)): OpenCode 2 support, including most of `src/v2-bridge.js` ([#76](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/76)).
- **Can H. Tartanoglu** ([@caniko](https://github.com/caniko)): separate saved state per session, so sessions in one project can run goals at the same time ([#39](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/39)).
- **HarryZhou** ([@harryzhou2000](https://github.com/harryzhou2000)): the `noInterruptOnUserMessage` and `noContinueWhileChildrenActive` options ([#53](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/53)) and continuing after compaction ([#58](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/58)).
- **[@fank](https://github.com/fank)**: placing the goal in the primary system prompt block ([#2](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/2)).

## License

MIT
