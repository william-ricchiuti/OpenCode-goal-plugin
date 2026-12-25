# opencode-goal-plugin

[![npm version](https://img.shields.io/npm/v/opencode-goal-plugin)](https://www.npmjs.com/package/opencode-goal-plugin)
[![CI](https://github.com/william-ricchiuti/OpenCode-goal-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/william-ricchiuti/OpenCode-goal-plugin/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A plugin that adds a `/goal` command to [OpenCode](https://opencode.ai/), a coding agent. You give it an objective. Each time the agent stops, the plugin sends it back to work until the agent reports that the goal is done and says what it checked, reports what is blocking it, or reaches a limit on turns, time, tokens or cost.

```
/goal fix the failing tests and run the suite --max-turns 20 --max-cost 5
```

> [!IMPORTANT]
> **Maintenance only: bug and security fixes, no new features.** OpenCode has had its own `/goal` since [v2.2.1](https://github.com/anomalyco/opencode/releases/tag/v2.2.1) (2026-10-29). On 2.2.1 or later, use the built-in one unless you need something in the right-hand column below.
>
> **By default, this plugin does not check that the work is really done.** It only requires the agent to write down what it checked. The built-in `/goal` is stricter by default: a reviewer judges the conversation every round. To have this plugin check the work, turn on [`completionAudit`](#checking-that-the-work-is-done).

| | Built-in `/goal` (2.2.2) | This plugin |
|---|---|---|
| Who decides it is done | A model reviews the conversation each round, counting tool output and not the agent's own claim | The agent, which must state what it checked. Optionally, a second read-only agent that opens the files itself ([off by default](#checking-that-the-work-is-done)) |
| Limits | Fixed: 50 rounds, 3 rounds without progress, 30 minutes waiting on background work | Turns, time, tokens and cost, set per goal or in config |
| Goals per session | One | Several, one running at a time, or an ordered queue |
| Commands | `pause`, `resume`, `clear` | Those, plus `status`, `history`, `list`, `add`, `focus`, `edit`, `sequence` |
| Agent tools and Plan mode | No goal tools | The agent can report through tools; a goal set in Plan mode waits |
| Works on | OpenCode 2.2.1+ | OpenCode 1.17.15+ and OpenCode 2 |

The plugin dates from May 2026, when OpenCode had no goal command.

To see it work, [`demo/`](demo/) is a two-test project with one bug and the `/goal` that fixes it.

## Install

OpenCode downloads the plugin itself. Add it to `~/.config/opencode/opencode.json`, or to `opencode.json` in one project, then restart OpenCode.

**OpenCode 2:**

```json
{
  "plugins": ["opencode-goal-plugin@0.11.5"]
}
```

**OpenCode 1** also needs the command declared:

```json
{
  "plugin": ["opencode-goal-plugin@0.11.5"],
  "command": {
    "goal": {
      "description": "Set a session-scoped goal and auto-continue until complete.",
      "template": "$ARGUMENTS",
      "agent": "build"
    }
  }
}
```

Keep the version number. OpenCode installs an entry without one once and then stays on that copy. To upgrade, change the number and restart. When you move from OpenCode 1 to 2, remove the `command.goal` entry. [More on upgrading](docs/reference.md#upgrading).

**With the built-in `/goal`:** by default this plugin takes over `/goal`. To keep both, set the option `commandName` to another word, such as `"objective"`, and use only one of them in a session. If you switch to the built-in, finish or clear your goals first, because it cannot read this plugin's saved state. [Tested combinations](docs/compatibility.md#built-in-goal-on-opencode-221-and-later).

## Use

| Command | What it does |
|---|---|
| `/goal <objective>` | Start a goal. Replaces the current one. |
| `/goal status` | Show state, limits used and the last result. Plain `/goal` does the same. |
| `/goal history` | Show recent events and the latest checkpoint. |
| `/goal pause` | Stop continuing, but keep the goal. |
| `/goal resume` | Continue after any stop, with fresh limits. |
| `/goal edit <objective>` | Change the objective. Limits already used stay used. |
| `/goal clear` | Remove all live goals in the session. `stop`, `off`, `reset`, `none` and `cancel` do the same. |
| `/goal add <objective>` | Start another goal and put the current one in the background. |
| `/goal list`, `/goal focus <number>` | See all goals; switch to one. Only the focused goal runs. |
| `/goal sequence a; b; c` | Run goals one after another. |
| `/goal help` | List the commands and flags. Changes nothing. Type it alone: `/goal help me with x` starts a goal. |

If you type a message while a goal is running, the goal pauses so that it does not talk over you. `/goal resume` hands control back.

Flags apply to one goal:

```
/goal ship the release --success "tests pass and changelog updated" --constraints "do not touch the public API"
/goal migrate the class components --max-turns 40 --max-minutes 60 --budget 400k
```

| Flag | Meaning |
|---|---|
| `--max-turns`, `--max-minutes` | How many times to continue; how long to run |
| `--max-tokens`, or `--budget 150k` | Context size limit |
| `--max-cost` | Spending limit in US dollars |
| `--success`, `--constraints` | What counts as done; what to leave alone. Quote text of more than one word |

`/goal edit` and `/goal sequence` take no flags. If the objective itself contains `--options`, put that part in triple backticks. [All flags](docs/reference.md#goal-flags).

For the example at the top of this page, `/goal status` starts out with data like this (shortened). OpenCode passes command results through the model, so the wording you see can differ:

```
Active goal: fix the failing tests and run the suite
State: active
Completion audit: evidence gate only (independent verifier off)
Auto-continues sent: 0/20
Context tokens: 0/200,000
Cost budget: unknown/$5.00
Elapsed: 0s/900s
```

## Limits

| Limit | Default | When it is reached |
|---|---|---|
| Continuations | 10 | One wrap-up message, then pause |
| Time | 15 minutes | One wrap-up message, then pause |
| Context size | 200,000 tokens | One wrap-up message, then pause. This happens at 80%, so at 160,000 |
| Cost | Off | One wrap-up message, then pause |
| Turns with no tool use | 2 in a row | Pause |
| Turns with almost no output and nothing new | 2 in a row | Pause |
| Prompts that OpenCode refuses | 3 in a row | Pause. Before that, the plugin tries again by itself after a few seconds |

Know these before you leave it alone:

- Limits are checked **between** turns. One long turn can pass the time or cost limit by any amount.
- Spending by subagents and by the verifier is not counted, and the cost limit does nothing if your provider reports no cost. For a hard limit, set one with your provider too.
- The agent cannot raise these limits, or resume a goal that you stopped with `/goal pause` or Esc. It can start a new goal in a turn that your own message opened; set `agentGoalAuthority` to `"status"` to keep it from replacing yours. A subagent cannot start a goal at all.

## Checking that the work is done

By default the plugin checks only that the agent wrote down what it verified. A bare "done" is refused, but the plugin does not test whether the statement is true.

To have the work checked, turn on `completionAudit`. On OpenCode 2:

```json
{
  "plugins": [
    { "package": "opencode-goal-plugin@0.11.5", "options": { "completionAudit": true } }
  ]
}
```

On OpenCode 1, use `"plugin": [["opencode-goal-plugin@0.11.5", { "completionAudit": true }]]` and keep the `command` entry.

A second agent in its own session then reads and searches the files before the goal is closed. If it rejects the claim, fails or times out, the goal pauses with the reason. The agent may resume and try again, but after three rejections in a row only you can continue the goal. It cannot run commands, so it cannot confirm "the tests pass" by running them. On OpenCode 2 it refuses to run if your global `permission` config has an `allow` or `ask` rule. It needs the option `registerAgents` left on and no agent of your own named `goal-verify`. [Details, and how to supply your own check](docs/reference.md#completion-verifier).

## Common options

| Option | Default | Effect |
|---|---|---|
| `maxTurns`, `maxDurationMs`, `maxTokens`, `maxCostUsd` | `10`, `900000`, `200000`, `0` (off) | Limits for every goal |
| `completionAudit` | `false` | Check the work with a second agent |
| `noInterruptOnUserMessage` | `false` | Keep going when you type a message |
| `sessionTitleStatus` | `false` | Show progress in the session title, such as `▶ ship the release · 3/10 · 2m · 45k/200k` |
| `agentGoalAuthority` | `"full"` | `"status"` stops the agent replacing, editing or clearing a goal |
| `restrictedAgents` | `["plan"]` | Agents under which a goal waits instead of running |
| `commandName` | `"goal"` | Use another command word |

[All options](docs/reference.md#options).

## Where goals are saved

Goals are saved in `.opencode/goals/` in the project, one folder per session. The files hold your goal text and the agent's notes, so keep that folder out of git. When the plugin creates the folder, it puts a `.gitignore` inside that keeps everything in it out of git. A folder made by an older version does not get one, so add `.opencode/goals/` to your own `.gitignore`. After a restart, a goal that was running comes back paused; `/goal resume` continues it. If the same session is open in two OpenCode processes, only the first can use goals. [How saving and locking work](docs/reference.md#saved-state).

## If a goal stops

Run `/goal status`. It gives the reason: your own message or pause, a question or permission request you turned down, a limit, a stall, a blocker, a provider error or a rejected check. Fix that, then run `/goal resume`. For "another process owns this session" and storage errors, see [troubleshooting](docs/reference.md#troubleshooting). `npx opencode-goal-plugin` checks the package and looks for an outdated cached copy.

Before you post state files or logs in an issue, read them: they can contain your goal text and local paths. Security reports go through [SECURITY.md](SECURITY.md).

## How it is built and tested

- **One core for two hosts.** OpenCode 1 and 2 have different plugin interfaces. `src/v2-bridge.js` translates version 2's into version 1's, so the goal logic exists once.
- **Saved state that survives crashes.** State files are replaced in one step, and an append-only event log rebuilds a damaged one. A lock per session keeps two processes from writing the same goal. If the plugin does not recognize a lock, it leaves it alone and stays inactive.
- **Tests that are themselves tested.** `npm run test:mutation` puts 164 deliberate bugs into the code ([the list](scripts/mutation-contract.mjs)), one at a time, and fails unless a test catches each one.
- **CI** runs the test suite on Node 18, 20, 22 and 24 on Linux, and the file and locking tests on macOS and Windows too.
- **Runs against real OpenCode servers.** `npm run smoke:v2-host` ([setup](docs/compatibility.md#running-the-live-acceptance-test)) starts a real OpenCode 2 server with a scripted model, so it costs nothing. It tests the plugin, not how well a model works towards a goal. It was run on 2.0.16, 2.0.26 and 2.2.2. A longer run of about 2.5 hours, also with a scripted model, added failed writes and reloads in the middle of a goal ([#81](https://github.com/william-ricchiuti/OpenCode-goal-plugin/issues/81)).

It relies on OpenCode plugin hooks marked experimental, so try it on your own OpenCode version before leaving it unattended. See [tested versions](docs/compatibility.md) and [tested models](docs/reference.md#tested-models).

To work on the code, see [CONTRIBUTING.md](CONTRIBUTING.md) and [loading a local checkout](docs/reference.md#loading-a-local-checkout).

## Contributors

Written and maintained by [William Ricchiuti](https://github.com/william-ricchiuti), with these contributions from other people:

- **Michel Weinachter** ([@datamoc](https://github.com/datamoc)): OpenCode 2 support, including most of `src/v2-bridge.js` ([#76](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/76)).
- **Can H. Tartanoglu** ([@caniko](https://github.com/caniko)): separate saved state per session, so sessions in one project can run goals at the same time ([#39](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/39)).
- **HarryZhou** ([@harryzhou2000](https://github.com/harryzhou2000)): the `noInterruptOnUserMessage` and `noContinueWhileChildrenActive` options ([#53](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/53)) and continuing after compaction ([#58](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/58)).
- **[@fank](https://github.com/fank)**: placing the goal in the primary system prompt block ([#2](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/2)).

This is an independent project, not affiliated with OpenCode. Product names belong to their owners. No endorsement is implied.

## License

[MIT](LICENSE)
