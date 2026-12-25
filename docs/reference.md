# Reference

Details behind the [README](../README.md). This page describes version 0.11.5. Changes in each version are in the [changelog](../CHANGELOG.md). Examples use `/goal`; if you set `commandName`, use that word instead.

- [Commands](#commands)
- [Goal flags](#goal-flags)
- [Options](#options)
- [How the loop works](#how-the-loop-works)
- [Limits in detail](#limits-in-detail)
- [How the agent reports](#how-the-agent-reports)
- [Completion verifier](#completion-verifier)
- [Agent tools](#agent-tools)
- [Plan mode](#plan-mode)
- [Session title status](#session-title-status)
- [Notices](#notices)
- [Saved state](#saved-state)
- [Upgrading](#upgrading)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Tested models](#tested-models)
- [Loading a local checkout](#loading-a-local-checkout)

## Commands

Control words work in any case and, except for `help`, with a filler word after them, so `/goal Resume` and `/goal pause now` do what they say. Anything longer is an objective: `/goal stop the memory leak` starts a goal.

- **`/goal <objective>`** replaces the focused goal. An objective can be up to 4,000 characters. Its quotes and line breaks are kept; only one pair of quotes around the whole objective is removed.
- **`/goal status`** (or plain `/goal`) shows a `State:` line: `active`, `blocked` (the agent named a concrete blocker) or `paused` (any other stop). A `Completion audit:` line says whether only the evidence text is checked or a verifier is on. For a finished goal it shows the accepted evidence and a `Verification:` line, for 7 days by default.
- **`/goal help`** (also `--help` and `-h`) lists the commands and flags and changes nothing.
- **`/goal history`** shows recent events (the last 20 are kept) and the latest checkpoint.
- **`/goal edit <objective>`** keeps the turns, time and tokens already used and the history, and clears a pause or blocker. A goal that has already hit a limit pauses again at the next idle; use `/goal resume` for fresh limits. It takes no flags.
- **`/goal resume`** continues the same objective with fresh limits after any stop.
- **`/goal clear`** removes all live goals in the session and their saved status, and ends a sequence. The event log keeps the record that they were cleared.
- **`/goal add <objective>`** keeps the current goal in the background and focuses the new one. It accepts the same flags as `/goal`.
- **`/goal list`** shows live goals, numbered, and up to 10 finished ones. **`/goal focus <number>`** switches. Only the focused goal runs; the others are paused. The focus survives a restart.
- **`/goal sequence a; b; c`** queues objectives separated by `;` or new lines (not inside quotes or triple backticks), and starts the next as soon as the current one completes. It takes no flags, holds up to 100 goals (also the most live goals a session can have), and every goal in it uses the configured limits.

While `status`, `history`, `list`, `pause` or `clear` is being reported, the plugin blocks every tool call, so that turn cannot do any work.

**Child sessions and forks.** A goal belongs to the session where it was set. A child session or a fork does not inherit it. OpenCode does not tell plugins which session a fork came from, and guessing from the title could attach a goal to the wrong one.

**Attachments.** Files attached to `/goal <objective>` are kept. If OpenCode cannot read one, the goal pauses with `attachment resolution error`.

## Goal flags

Write `--flag value` or `--flag=value`. Quote text of more than one word: `--success="tests pass"`. Curly quotes, and a long dash in place of `--`, work too. An unknown flag, a missing value, or a number that is not a positive whole number is refused with an error, and no goal is set. (`--max-cost` and `--budget` also accept decimals.)

| Flag | Meaning |
|---|---|
| `--max-turns <n>` | Number of continuations |
| `--max-minutes <n>`, `--max-duration-ms <n>` | Time |
| `--max-tokens <n>` | Context size |
| `--budget <n>` | The same, with a `k` or `m` suffix, such as `100k` or `1.5m` |
| `--max-cost <usd>` | Spending in US dollars |
| `--success <text>` (or `--success-criteria`) | What counts as done, up to 2,000 characters |
| `--constraints <text>` (or `--non-goals`) | What to leave alone, up to 2,000 characters |
| `--mode <normal\|ordered>` | `ordered` tells the agent to keep to the order of steps inside one objective. For separate goals, use `/goal sequence` |
| `--cooldown-ms <n>` | Shortest wait between continuations |
| `--no-progress-threshold <n>` | Output tokens below which a turn counts as low output |
| `--no-progress-turns <n>` | Stalled low-output turns in a row before pausing |
| `--no-tool-turns <n>` | Turns without tool use in a row before pausing. `0` is refused here; to turn the check off, set the option `noToolCallTurnsBeforePause` to `0` |

Text inside triple backticks is never read as flags. The backticks are removed:

````text
/goal run ```pytest --maxfail=1 --disable-warnings``` and fix every failure
````

## Options

Unknown options and values the plugin cannot use are listed in one warning in OpenCode's log at startup. `"true"` and `"false"` written as text are read as true and false.

OpenCode 2 takes options in an object:

```json
{
  "plugins": [
    { "package": "opencode-goal-plugin@0.11.5", "options": { "maxTurns": 20 } }
  ]
}
```

OpenCode 1 takes a pair. Keep the `command.goal` entry from the [README](../README.md#install) as well:

```json
{
  "plugin": [
    ["opencode-goal-plugin@0.11.5", { "maxTurns": 20 }]
  ]
}
```

### Limits and pausing

| Option | Default | Meaning |
|---|---|---|
| `maxTurns` | `10` | Continuations per goal |
| `maxDurationMs` | `900000` | Time per goal (15 minutes) |
| `maxTokens` | `200000` | Context size |
| `budgetWrapupRatio` | `0.8` | Part of `maxTokens` at which the goal wraps up and pauses. More than 0 and less than 1 |
| `maxCostUsd` | `0` | Spending in US dollars. `0` is off |
| `minDelayMs` | `1500` | Shortest wait between continuations |
| `maxRecentMessages` | `50` | How many recent messages to read when looking for the agent's last turn. Raise it for long sessions with many tool calls |
| `noProgressTokenThreshold` | `50` | Output tokens below which a turn counts as low output |
| `noProgressTurnsBeforePause` | `2` | Stalled low-output turns in a row before pausing |
| `noToolCallTurnsBeforePause` | `2` | Turns without tool use in a row before pausing. Set `0` for work that needs no tools, such as writing |
| `maxPromptFailures` | `3` | Failed prompts in a row before pausing ([retries](#limits-in-detail)). Also the number of badly formed reports (done without evidence, blocked without a reason) |
| `warnTurnsRemaining` | `3` | When this many continuations are left, the prompt says that limits are near |
| `warnDurationMsRemaining` | `60000` | The same for time |
| `warnTokensRemaining` | `25000` | The same for context tokens |
| `noInterruptOnUserMessage` | `false` | `true`: your messages do not pause the goal, and steer the next continuation. `/goal pause` then stops it |
| `noContinueWhileChildrenActive` | `false` | `true`: wait while the session has running subagents or background tasks |

About `noContinueWhileChildrenActive`: each wait is shown in `/goal status` and the history. It adds two calls to OpenCode each time the session goes idle. The goal continues without waiting if OpenCode cannot report child sessions, if there are more children than the plugin can track, or if a child has its own goal. If a child never reports that it finished, the goal keeps waiting.

### Commands, agents and tools

| Option | Default | Meaning |
|---|---|---|
| `commandName` | `"goal"` | The command word. A leading `/` is ignored. On OpenCode 1, declare the same word under `command` in your config; on OpenCode 2 nothing else is needed |
| `registerCommand` | `true` | `false`: no slash command |
| `registerTools` | `true` | `false`: no [agent tools](#agent-tools) |
| `agentGoalAuthority` | `"full"` | `"status"`: the agent cannot replace, edit or clear a goal. Any value other than `"full"` or `"status"` counts as `"status"` |
| `registerAgents` | `true` | Add the `goal` and `goal-verify` agents. Existing agents with those names are left as they are, and your default agent is never changed |
| `goalAgentName`, `verifierAgentName` | `"goal"`, `"goal-verify"` | Names for those agents. They must differ |
| `restrictedAgents` | `["plan"]` | Agents under which a goal waits. Case does not matter. `[]` turns this off |
| `allowGoalExecutionFromPlan` | `false` | `true`: goals run under those agents too |

### Verifier

| Option | Default | Meaning |
|---|---|---|
| `completionAudit` | `false` | Turn on the [verifier](#completion-verifier). With `registerAgents: false` the plugin fails to load with an error. If your config already has an agent with the verifier's name, setup fails on OpenCode 1, and on OpenCode 2 every completion is rejected. Use `verifierAgentName` to pick a free name |
| `auditorOptions.timeoutMs` | `120000` | How long to wait for a verdict |
| `auditorOptions.failurePolicy` | `"reject"` | What to do if the verifier cannot run or times out. `"approve"` closes the goal without a check |
| `auditor` | none | Your own check, a function. Used instead of `completionAudit` |

### Display

| Option | Default | Meaning |
|---|---|---|
| `sessionTitleStatus` | `false` | Show progress in the [session title](#session-title-status) |
| `lifecycleMessages`, `auditMessages` | `true` | Show [notices](#notices) |
| `lifecycleMessenger(sessionID, text)`, `auditMessenger(sessionID, text)` | none | Functions that receive the notices instead |

### Storage

| Option | Default | Meaning |
|---|---|---|
| `persistState` | `true` | `false`: keep goals in memory only, with no event log |
| `stateFilePath` | `<project>/.opencode/goals/state.json` | Where to save. Setting it, even to the default, turns off migration from old locations and the check that the path stays inside the project |
| `ledgerFilePath` | `<stateFilePath>.ledger.jsonl` | Old single event log to read during migration. New logs are always next to each session's state file |
| `ledgerMaxBytes` | `2097152` | Size at which the event log starts a new file |
| `ledgerRetentionFiles` | `3` | Old log files to keep, 0 to 10. `0` discards the log at the size limit |
| `resultRetentionMs` | `604800000` | How long `/goal status` can show a finished goal (7 days) |
| `maxStoredResults` | `200` | Finished-goal summaries kept in memory |

### For programs that embed the plugin

`sdkShape` says how the OpenCode client takes arguments: `"legacy"` (`{ path, body, query }`, the default) or `"flat"` (`{ sessionID, ... }`). On OpenCode 2 it is always `"flat"`. Reads may be retried in the other form after an argument error; writes never are, so set it correctly. Function options can only be passed in code:

```js
await GoalPlugin(
  { client },
  {
    completionAudit: true,
    auditorOptions: { timeoutMs: 60_000, failurePolicy: "reject" },
  },
)
```

Types are in [`index.d.ts`](../index.d.ts).

## How the loop works

1. `/goal <objective>` saves the goal and replaces the command text with a work instruction containing the objective. The plugin also adds the goal to the system prompt.
2. When the session goes idle, the plugin sends a prompt with the limits left and the rules for reporting. It uses the agent, model and variant that started the goal. After the wait between continuations it checks again that nothing has changed: no message from you, no newer turn, no switch to Plan, no rejected permission, no dismissed question, no abort and no provider error.
3. It stops when the agent makes a valid report, a limit is reached, or the agent seems stuck.
4. When OpenCode compacts the conversation, the plugin adds a summary built from the saved goal (objective, status, limits used, checkpoints, events). It also turns off OpenCode's own continuation after compaction, so the two do not collide.
5. If you send a message, the goal pauses and the plugin asks OpenCode to abort a continuation that has already started.

Wherever the plugin repeats the goal to a model (system prompt, compaction summary, verifier), the text is wrapped in `<goal_objective>` tags and labelled as user data. In the turn that `/goal` starts, it is plain text. In all of them, text that imitates the plugin's own tags is made harmless, and the agent is told that the goal does not override system, developer, tool or repository instructions. This lowers the risk from hostile text and does not remove it; see [SECURITY.md](../SECURITY.md).

## Limits in detail

**Tokens.** The plugin uses the largest context size seen during the goal: the total OpenCode reports for a message or, if there is none, input, output, reasoning and cache tokens added up. It is a size, not a running total of tokens spent.

**Cost.** The sum OpenCode reports for the session's agent messages during the goal. If the provider reports no cost, the limit never triggers. `/goal status` shows `Cost budget: spent/limit`.

**Between turns only.** The plugin acts when the session goes idle and cannot interrupt a running turn. Subagents and the verifier spend in their own sessions, which are not counted.

**No tool use.** Counts continuation turns in which the agent used no tool. A turn that uses any tool, or hands work to a subagent, resets the count.

**No progress.** Counts continuation turns with fewer than 50 output tokens and no new text. A turn that used a tool or reported reasoning tokens does not count.

**Compaction.** If OpenCode compacts the conversation twice with no productive turn in between, the goal pauses with `stalled compaction`.

**Context overflow.** If a turn is too long for the model, OpenCode normally compacts the conversation and tries again, and the goal keeps running. If the session goes idle without a compaction, the goal pauses with `provider error`.

**Failed prompts.** If OpenCode refuses a continuation, or the conversation cannot be read after a command, the plugin tries again by itself. The wait doubles each time: with the default `minDelayMs`, 3 seconds after the first failure and 6 after the second. At the third failure (`maxPromptFailures`) the goal pauses with `auto-continue failures`. A prompt that gets through takes one failure off the count and does not reset it. Stopping, clearing or replacing the goal cancels a waiting retry.

**At a limit.** For turns, time, tokens and cost, the plugin sends one last prompt asking what is done, what remains and the next step, and then pauses. A valid report in that turn still counts. Only you can continue after a limit, with `/goal resume`.

## How the agent reports

The agent ends its reply with one of these, or calls `goal_complete` or `goal_block`:

```
[goal:evidence] ran npm test (83 passing), verified the build output
[goal:complete]
```

```
The deploy step needs a production API token I don't have.
[goal:blocked]
```

- `[goal:complete]` counts only if the evidence is right before it: on the `[goal:evidence]` line, or on a single line between the two markers. Otherwise the plugin asks for the evidence.
- `[goal:blocked]` counts only if the line before it says what the blocker is.
- Each marker must be on its own line at the end. Without the brackets they work too. "Goal complete" in a sentence does not count.

## Completion verifier

With `completionAudit: true`, a completion claim that passes the evidence check goes to a second agent, `goal-verify`, in its own session. It may use only `read`, `glob` and `grep`, and answers `[audit:approved]` or `[audit:rejected]` with a reason. An approved goal is closed. A rejected one pauses with `audit rejected`. The agent may resume it, fix the gap and claim completion again. After three rejections in a row it can do neither, and the goal waits for your `/goal resume` or `/goal edit`. A verifier that fails or times out counts as a rejection too, unless `failurePolicy` is `"approve"`.

- **It cannot run commands.** "The tests pass" is only as good as what the files show.
- **It rejects when in doubt.** An unavailable API, provider error, timeout or unclear verdict rejects. `failurePolicy: "approve"` changes this for failures to run, never for a negative or unclear verdict.
- **On OpenCode 2 it refuses to run** if your global `permission` config has an `allow` or `ask` rule, because OpenCode adds those to every agent. Put them on the agents that need them. It also refuses if its prompt or permissions were changed.
- OpenCode 2.2.2 also lists its `skill` tool to the verifier, but the verifier's rules deny it.
- Its session is deleted afterwards, except on OpenCode 2.0.16, which gives plugins no way to delete one.

To use your own check, pass `auditor` in code. An error in it counts as a rejection. If the agent has rewritten the objective, `goal.originalObjective` holds the original (otherwise it is an empty string), and your function has to take it into account.

```js
auditor: async ({ goal, sessionID, latestText }) => ({ approved: false, reason: "changelog missing" })
```

## Agent tools

| Tool | Purpose |
|---|---|
| `goal_status`, `goal_set`, `goal_pause`, `goal_resume`, `goal_block`, `goal_complete` | Main tools. They return JSON with `ok`, `operation` and an `error` code |
| `get_goal_history`, `update_goal`, `clear_goal` | Older tools with plain-text answers. `update_goal` takes `evidence` as plain text |
| `get_goal`, `set_goal` | Older names for `goal_status` and `goal_set`. OpenCode 1 only |

That is 11 tools on OpenCode 1 and 9 on OpenCode 2. They act on the same goals as the commands, and completing a goal in a sequence starts the next. No other package is needed for them.

**`goal_complete`** needs a `summary` of up to 500 characters. It also takes criteria with evidence, checks (`passed`, `failed` or `not-run`), changed files and known limitations. A failed check, or a criterion without evidence, is refused.

**What the agent cannot do:**

- `goal_resume` keeps the limits already used. It is refused when a limit is reached (`limit_reached`), or when you stopped the goal with `/goal pause`, Esc, a rejected permission or a dismissed question (`held_by_user`).
- `goal_set` works only in a turn that your own message started, and cannot set limits above the ones you configured. It is refused for a goal that you stopped (`held_by_user`) or whose completion was rejected three times in a row (`audit_retry_limit`), and so is `clear_goal`; type `/goal <objective>` or `/goal clear` yourself. Otherwise it can replace the goal in such a turn, and the new one starts with fresh limits at the configured values, whatever flags the old goal had.
- `goal_set` is refused in a subagent's session (`agent_authority`), because a goal there would run outside the limits of the main session. It is also refused when the plugin asks OpenCode whether the session is a subagent's and gets no answer.
- After three rejected completions in a row, the agent can neither resume the goal nor claim completion (`audit_retry_limit`) until you run `/goal resume` or `/goal edit`. The count is saved, so a restart does not clear it.
- `update_goal` cannot change the objective of a goal that you stopped.
- With `agentGoalAuthority: "status"`, it cannot replace, edit or clear a goal. It can still complete, block, pause or resume one, and start one when there is none. With the default, `"full"`, it can rewrite the objective. The built-in verifier then sees both versions and is told that the original decides, even if you asked the agent for the change in chat. Use `/goal edit` to change what the goal is. In a turn that you started, the agent can also replace the goal, and the new one starts a new count of rejections.

## Plan mode

While an agent in `restrictedAgents` is active, a new goal is saved but does not start (`plan agent active`), and a running goal pauses. Switch to an agent that may make changes and run `/goal resume`.

The plugin holds back only its own loop. The turn that carries your `/goal` command still goes to the model, with an instruction not to start work, and tool calls are blocked during that turn. What you ask the agent in later turns is not affected.

**On OpenCode 1**, the command runs under the agent in `command.goal.agent`. With `"agent": "build"`, as in the install example, the first `/goal` of a session runs as `build` even if Plan is selected. Leave `agent` out if you want Plan mode to hold it. OpenCode 2 always uses the selected agent.

## Session title status

With `sessionTitleStatus: true`, the session title shows the goal:

```
▶ ship the release · 3/10 · 2m · 45k/200k
```

That is the state, objective, continuations, time and context tokens. `▶` is running, `⏸` paused, `⛔` blocked and `✅` done. Blocked is shown before paused, and the clock stands still while a goal is stopped. A finished goal reads `✅ ship the release · 3 turns · 2m · 45k`. The title updates on goal commands and when the session goes idle, compacts or is interrupted, not while the agent is writing. `/goal clear` restores your title. If OpenCode is killed, the original title is lost and you have to rename the session. A title update that fails does not stop the goal. The option is off by default because it overwrites your title.

## Notices

The plugin reports changes (created, paused, resumed, completed and so on, but not every continuation) in OpenCode's log and as a short pop-up, where OpenCode allows it. OpenCode 2 gives plugins no log, so warnings and errors go to the console there. Notices never call a model, and a failed one changes nothing.

`lifecycleMessages` covers changes to a goal and `auditMessages` covers completion and blocker checks. If you turn off only `auditMessages`, a completion or blocker still gets one lifecycle notice. Audit notices say whether a verifier checked the work or only the evidence text was present. They do not turn the verifier on. In OpenCode's log they leave out the objective, the blocker and the verifier's reason; the pop-up and `auditMessenger` get the full text.

## Saved state

The location is the first of these that is set: the `stateFilePath` option, the `OPENCODE_GOAL_STATE_PATH` environment variable, or `<project>/.opencode/goals/state.json`. Each session has its own folder below it:

```
.opencode/goals/state.json.sessions/<sha256 of the session ID>/
  state.json                  current goals
  state.json.ledger.jsonl     event log
  state.json.lock             lock
  state.json.lock.claims-v2/  which process owns the lock
```

- **Access.** Folders and files are readable by your user only, where the system supports that. They are not encrypted and are not synced between machines. When the plugin creates the default `.opencode/goals` folder, it puts a `.gitignore` with the line `*` in it, so git ignores the whole folder. It never adds one to a folder that already exists or to a custom path; for those, add the folder to your own `.gitignore`.
- **Recovery.** If `state.json` is missing or damaged, unfinished goals are rebuilt from the event log. A damaged file is kept as `state.json.corrupt.*`. Completed and blocked events are written to the log before the state file, so they survive a failed save. A single damaged goal in an otherwise valid file is rebuilt the same way, with fresh counters, and a copy of the file is kept. A log entry can be up to 64 KB. Recovered goals are always paused, including the next goal of a sequence.
- **Migration.** On first use in a project with no saved goals, the plugin moves goals from `~/.opencode-goal-plugin/state.json` and `${XDG_STATE_HOME:-~/.local/state}/opencode-goal-plugin/state.json`, and renames the old files to `.migrated…`. It does not do this if you set the location yourself.

**One process per session.** If a second OpenCode process opens the same session, chat and other tools work there, but goal commands and tools answer that another process owns it (`session_owned_elsewhere`). When the first process exits, run the command again. To work in parallel, fork: `opencode --continue --fork` or `opencode --session <id> --fork`. A lock is never taken over just because it is old. On OpenCode 2, a reload in the same process hands the session over by itself, with the goal paused.

**If storage does not work** (read-only project, full disk, `.opencode` is a symbolic link, or a file system without hard links or exact timestamps), goal commands answer `persistence_unavailable` and everything else keeps working. The log has the path and the error. The same happens if a saved file exists but cannot be read: it is left alone, and the next goal command tries again. If you delete the goals folder while a goal runs, that goal stops. Run `/goal status` to see whether it is still there: if the plugin saved it once more before it noticed, it comes back paused; otherwise it is gone. Set `stateFilePath` to a folder you can write to, or set `persistState` to `false`.

**Lock format.** `state.json.lock` is a hard-linked file dated in the future (1 January 2038; older files dated 2100 are accepted), which stops older releases from taking the lock. A file within 30 seconds of its date, or past it, is refused. Current releases decide ownership from the claim files alone. Older, incomplete or changed layouts are refused, not rewritten. Run the same plugin version in every process that shares a session. More in the [compatibility policy](compatibility.md#supported-package-surface).

## Upgrading

The plugin needs OpenCode 1.17.15 or newer, or OpenCode 2, and Node.js 18 or newer. CI covers Node 18, 20, 22 and 24, and runs the file and locking tests on Linux, macOS and Windows.

Change the version in your config and restart OpenCode. Upgrade every OpenCode process that shares goals before you resume work. Goals that were running load paused.

Entries without a version stay on the copy that was first installed:

- **OpenCode 1** keeps it in `~/.cache/opencode/packages/opencode-goal-plugin@latest/` (`opencode debug paths` shows the cache folder). Delete the `opencode-goal-plugin*` folders there and restart.
- **OpenCode 2** keeps it in `~/.cache/opencode/npm/opencode-goal-plugin@latest/` until you run `opencode plugin update`. Newer releases, such as 2.6.7, update an entry written as `@latest` themselves.

You can also add the plugin from the command line:

```sh
opencode plugin add opencode-goal-plugin@0.11.5        # OpenCode 2
opencode plugin opencode-goal-plugin@0.11.5 --global   # OpenCode 1; add the command entry yourself
```

**From OpenCode 1 to 2.** The `plugin` key still works. Remove `command.goal`: OpenCode 2 registers it after the plugin's own command. The plugin puts its command back and logs a warning if it cannot.

**To the built-in `/goal`.** Finish or clear your goals, remove the plugin entry and restart. The built-in knows only `pause`, `resume` and `clear`. `/goal status`, `/goal stop` or `/goal edit x` starts a new goal with those words and replaces the current one, and flags become part of the objective.

## Troubleshooting

1. Run `/goal status`, then `/goal history`. Most stops are deliberate: your message, a limit, a stall, failed prompts or a rejected check. Fix the cause, then run `/goal resume`.
2. **"Another process owns this session."** Close that process and repeat the command, or fork. After a crash the plugin clears the old lock itself, except when the computer's or container's hostname has changed, when the old process number now belongs to another program, or when a restarted container gave the OpenCode 1 terminal UI the same number. The message names the process. If you are sure no OpenCode process has the session open, delete `state.json.lock` and `state.json.lock.claims-v2` in that session's folder. Keep the state file and the event log.
3. **An old, incomplete or unknown lock.** Close every OpenCode process that could have the session open and upgrade them. If the message stays, delete the same two items, or fork. Do not point two copies of one session at different `stateFilePath` values; their histories would diverge.
4. Look in OpenCode's log for storage, prompt or verifier errors.
5. If goals seem to be missing, check the location under [Saved state](#saved-state). A relative path depends on the folder in which OpenCode started.
6. Run `npx opencode-goal-plugin` to check the package and look for an outdated cached copy.

There is no command that dumps everything, on purpose: one OpenCode process can serve several projects, and the dump would show all of them to the model.

## Known limitations

- **Command output goes through the model.** OpenCode sends custom commands to the model as prompts, so it may shorten or reword what `/goal status` reports. The saved state is what counts.
- **Reports depend on the model.** Without a verifier, the plugin takes the agent's word for what it checked.
- **Experimental hooks.** The plugin depends on OpenCode plugin hooks that can change between versions.
- **System prompt on OpenCode 1.** Up to 0.11.4, the goal never reached the system prompt there. The work instruction and the continuation prompts did carry it.

## Tested models

These runs used real OpenCode 1 processes and **older versions of the plugin**, named in the first column. Version 0.11.5 was not run against these models. The results were read from the saved state, not from what the terminal showed. They are single runs, not measurements of how reliable a model is.

| Plugin | OpenCode | Model | Result |
|---|---|---|---|
| 0.6.2 | 1.17.15 | `opencode/deepseek-v4-flash-free` | Continued and completed through the `goal_complete` tool |
| 0.5.0 | 1.17.15 | `opencode-go/qwen3.7-plus` | First said it was done without evidence, was refused, then completed correctly |
| 0.5.0 | 1.17.15 | `opencode-go/glm-5.2` | Completed correctly the first time |
| 0.5.0 | 1.17.15 | `deepseek/deepseek-chat` | Completed correctly the first time; also fixed the [demo](../demo/) |
| 0.9.0 | 1.18.25 | `opencode/nemotron-3.5-lightning-free` | Completed correctly; a goal set in Plan mode stayed on hold |
| 0.7.0 | 1.18.11 | Scripted local model | Create, status, pause, resume and edit worked |
| 0.10.0 | 1.18.29 | Scripted local model | Continue, complete and block all worked |

Details of the 1.17.15 runs are in [providers.md](providers.md); OpenCode 2 results are in [compatibility.md](compatibility.md#opencode-2).

Some model servers (certain Qwen, llama.cpp and Mistral setups) accept only one system message, at the start. The plugin adds the goal to the existing one, which avoids that error.

## Loading a local checkout

Run `npm ci` in the checkout first; the plugin needs its `zod` dependency. Copying `src/goal-plugin.js` elsewhere on its own does not work. Use the npm package for anything but development.

**OpenCode 1**, together with the `command.goal` entry:

```json
{
  "plugin": ["file:///absolute/path/to/opencode-goal-plugin/src/goal-plugin.js"]
}
```

**OpenCode 2** does not load a single file from config. It logs a warning, and on 2.2.1 and later the built-in `/goal` answers instead. In the project you are testing in, create `.opencode/plugins/goal.js` with one line and put nothing else in that folder:

```js
export { default } from "file:///absolute/path/to/opencode-goal-plugin/src/goal-plugin.js"
```

A packed copy also works on OpenCode 2: run `npm pack`, then use `"plugins": ["file:/absolute/path/to/opencode-goal-plugin-0.11.5.tgz"]`.

To check it by hand: `/goal status` should report no goal. Then run `/goal inspect this repo and stop immediately with [goal:blocked] if you need user input`, and try `/goal status`, `/goal pause`, `/goal resume` and `/goal clear`. The automated checks are listed in [CONTRIBUTING.md](../CONTRIBUTING.md).
