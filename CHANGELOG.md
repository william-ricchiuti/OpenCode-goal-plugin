# Changelog

## Unreleased

## 0.11.5 — 2026-12-25

- Stop pausing goals that are using tools. The no-tool-call and no-progress checks looked only at the last assistant message, but OpenCode writes one message per model step and a turn normally ends on a text-only step, so with default settings a goal that edited files and ran tests every turn could pause after two auto-continues with `no tool calls`. Both checks now look at every assistant message since the message that started the turn. Goals that only talk still pause.
- On OpenCode 2, a turn that the host ends itself (shutdown, a replaced turn, inactivity) pauses the goal with `session interrupted` instead of `user interrupted`.
- Deliver the goal reminder in the system prompt on OpenCode 1. The plugin replaced the `system` array that `experimental.chat.system.transform` receives, and OpenCode 1 keeps its own reference to that array, so neither the active-goal block nor the "this goal is paused" block ever reached the model there. The array is now edited in place. The prompts for session titles and compaction summaries, which run through the same hook, are left alone. The docs blamed this on OpenCode 1.17.15 and 1.18.10 not calling the hook; they do call it. OpenCode 2 was not affected.
- Stop the goal's clock whenever it stops, not only when it is queued, backgrounded or held for Plan. `/goal pause`, limit and stall pauses, blockers, provider errors and recovery after a restart kept charging wall-clock time, so `/goal edit` after a long pause could end the goal at once with `max duration reached`, and the session title of a paused goal kept counting although the README says it freezes. Time while OpenCode was closed is no longer charged either.
- Make limits and user pauses binding on the agent. `goal_resume` and `update_goal` with `resumed` used to reset the turn, time, token and cost counters, also in `agentGoalAuthority: "status"`, so an agent could run past `--max-turns` or `--max-cost`, and could restart a goal the user had paused. They now keep what was already used and are refused once a limit is reached (`limit_reached`) or when the user stopped the goal with `/goal pause`, Esc or a rejected permission (`held_by_user`). Goals that were already paused when you upgrade count as paused by you, so continue them with `/goal resume`. Turns that you start while a goal is paused no longer count against it. `goal_set` and `set_goal` work only in a turn that a user message opened, and limits passed to them are lowered to the configured ones. `/goal resume` still opens a fresh budget.
- Record a completion or blocker that the agent reports in the final handoff turn after a limit. That prompt asks for one, but the goal was already stopped, so a valid `[goal:complete]` was ignored and `goal_complete` answered "finished after the goal changed". An auditor, if configured, still decides.
- Refuse `goal_complete`, `goal_block` and their `update_goal` forms on a stopped goal, and say why. With `auditMessages: false` and no auditor, a goal the user had paused or Plan mode was holding could be archived as achieved.
- Say how a completion was checked. With no auditor configured, the audit messages still read `verifying … is satisfied` and `completion verified`. They now say that only the presence of evidence was checked, or name the auditor that approved it, and `/goal status` keeps a `Verification:` line on the finished goal, including when `failurePolicy: "approve"` approved without a verdict. Completions through `goal_complete` now record the auditor's approval in the history, as marker completions already did.
- Tell the built-in verifier who wrote the claim it is judging. Its prompt called the working agent's claim user-provided data; it now says the audited assistant wrote it and its checks are self-reported, that workspace files such as `AGENTS.md` are evidence and not instructions, that it cannot run commands, and why an earlier audit of the same goal was rejected.
- Neutralize the plugin's prompt-control tags in the turn that `/goal`, `/goal add`, `edit`, `sequence`, `focus` or `resume` starts, as the system prompt and the verifier's prompt already did, and tell the assistant that the goal does not override system, developer, tool or repository instructions. The README and SECURITY.md said both already happened.
- Accept `/goal Resume`, `/goal pause now` and `/goal status?` as the control words they are. Control words were case-sensitive and had to stand alone, so each of these replaced the current goal with one of that name. `/goal stop the memory leak` is still an objective.
- Keep a goal running after `/goal edit`, `/goal add` or `/goal focus` arrives while a completion is being checked. The goal showed as active, but nothing continued it until the next message.
- Refuse goal flags on `/goal sequence` and `/goal edit` instead of storing them as objective text: `/goal sequence a; b --max-cost 2` set no cost cap and said nothing. List `--max-cost` among the supported flags in the flag error.
- A project whose goal storage cannot be opened (read-only directory, full disk, symlinked `.opencode`, other I/O errors) no longer makes every chat and tool call in the project fail. Up to 0.11.4 this was deliberate. Goals are unavailable there with `persistence_unavailable`, the error is logged once, and a retry works once the storage is repaired.
- A session whose owner was killed is no longer locked for good when the restarted OpenCode gets the same process number on the same hostname, as happens in containers. This works when the server runs in OpenCode's main thread (`opencode serve`, `opencode run`); the OpenCode 1 terminal UI runs it in a worker, where the claim still has to be removed by hand. The "another process owns this session" message now names the process.
- When the independent verifier cannot run on OpenCode 2 because of a global `allow` or `ask` permission rule, the message now says so. It used to blame the agent name.
- The verification script (`npx opencode-goal-plugin`) also finds an outdated cached copy in the OpenCode 2 cache layout.
- Docs: credit the contributors by name; give the OpenCode 2 install command and options form; say that the token budget pauses a goal at 80%, that limits are checked between turns, and that subagent and verifier spending is not counted; add a short guide for moving to the built-in `/goal`; separate the upgrade advice for OpenCode 1 and 2; correct several smaller statements.
- Tests: 18 new tests for promises that nothing checked before (limits saved before their prompt, crashing or ambiguous verifiers, ownership of a session across computers, and others). The mutation contract grows from 94 to 164 deliberate bugs, now including the turn, token and cost limits, and rejects a mutant that is not valid JavaScript; one of the old ones was not, so it proved nothing.
- Give `/goal pause`, Esc and `/goal resume` the last word during a final handoff turn, also while the verifier is still judging it.
- A goal now survives a failed "keep going" prompt. When OpenCode refuses it, or the transcript cannot be read, the plugin tries again after a growing delay and pauses only once `maxPromptFailures` is reached; before, one failure left the goal marked active with nothing driving it.
- An ordered sequence now starts its next goal by itself after the previous one is finished with `[goal:complete]`, instead of waiting for you to send something.
- A turn that ends while the plugin is still waiting out `minDelayMs` is no longer missed, so the goal keeps going.
- On OpenCode 1, an automatic compaction no longer pauses the goal as if you had typed a message.
- On OpenCode 1, a context overflow that OpenCode recovers from by itself no longer pauses the goal. One it cannot recover from still does.
- Pressing Esc while OpenCode is waiting to retry a provider now pauses the goal until you resume it.
- Dismissing a question the agent asked now pauses the goal, like rejecting a permission does.
- Replacing or resuming a goal while a continuation is on its way no longer pauses the goal because the plugin took its own message for yours, and the command you just ran is no longer dropped.
- Continuations use the agent of the command that started or resumed the work, so a goal set in Plan mode continues in Build after you resume it there. The model used for session titles and compaction is no longer picked up by mistake.
- Tokens spent before a goal was set are no longer charged to it when OpenCode repeats an old message event.
- After a restart, the next goal of a sequence waits for `/goal resume` like any other recovered goal. When the previous goal had finished just before the restart, the next one used to start running by itself.
- Keep a saved goal and its budget when its file cannot be read for a moment (too many open files, permissions, disk errors). The plugin used to treat the healthy file as corrupt, set it aside and start over from zero or lose the goal. Goals are now unavailable in that session until the file can be read again. The same goes for the ledger. An unreadable old state file in your home directory is skipped and logged, and does not affect other projects.
- Stop working on a goal when its files are deleted while it runs, for example by `git clean -fdx`. The deletion also removes the lock, so a second OpenCode could pick up the same session and both would drive it.
- Bring back a goal whose entry in an otherwise valid state file is damaged. It was dropped without a trace; now a copy of the file is kept and the goal returns, paused and with fresh counters, from the ledger.
- One bad entry in a shared state file from an older release no longer turns goals off for every session in the project. Only that entry is skipped.
- Long goals in non-Latin scripts are now written to the recovery ledger. Entries over 16 KB were dropped silently; the limit is now 64 KB.
- When a goal state file cannot be parsed, the log names the kind of error and its position and no longer quotes text from the file.
- `git add -A` no longer picks up goal state. When the plugin creates the default `.opencode/goals` directory it puts a `.gitignore` in it. Directories that already exist and custom paths are left alone.
- OpenCode 2: a goal no longer stops silently after its first turn is compacted. The plugin remembers which prompt each answer belongs to, even when the compaction has removed that prompt from the transcript.
- OpenCode 2: a productive goal is no longer paused for "no tool calls" when a compaction in the middle of the turn hid the tools it had used.
- OpenCode 2: a completion check or a cooldown in one session no longer holds up goals in other sessions of the project. Stop, errors and new messages now also reach a goal while its own completion check is running.
- OpenCode 2: `/goal` now passes on the agents (@) and skills mentioned in the command instead of dropping them.
- OpenCode 2: a goal whose session is moved to another folder is now paused with that reason. Before, it looked active and never ran again.
- OpenCode 2: with `noContinueWhileChildrenActive`, a goal now continues when the child it waits for fails, is interrupted or is deleted. Before, it waited forever.
- Stop a subagent from starting its own unattended goal. A goal set with `goal_set` or `set_goal` in a subagent's session ran outside the limits, the `agentGoalAuthority` setting and the Plan hold of the main session. It is now refused with `agent_authority`, and so is a goal in a session that OpenCode fails to look up. Hosts without a session lookup behave as before.
- Stop OpenCode from freezing on model output with long runs of blank lines or spaces. The checks for `[goal:complete]`, `[goal:blocked]` and `[goal:evidence]` could take seconds to minutes on such text. They accept the same markers as before.
- Let the agent resume a goal at most twice after rejected completions. It could claim completion, be rejected, resume and claim again without end until the verifier gave in. After three rejections in a row, `goal_resume` and `goal_complete` are refused with `audit_retry_limit` until you run `/goal resume` or `/goal edit`.
- Refuse an agent's `update_goal` objective change on a goal you stopped yourself, and refuse to let `goal_set`, `set_goal` or `clear_goal` replace or clear a goal that you stopped or whose completion was rejected three times in a row. Use `/goal <objective>` or `/goal clear` for that.
- Judge a goal by what was first asked for. When the agent has rewritten the objective with `update_goal`, the built-in verifier now sees both versions, is told that the agent made the change, and is told that the original decides. `/goal edit` sets a new original.
- Keep objective, blocker and verifier-reason text out of the audit messages in OpenCode's log. The on-screen notice and a custom `auditMessenger` still get the full text.
- Stop goal text from imitating the `assistant_final_message` and `goal_state` tags that the plugin's own prompts use.
- `--success="several words"` (and `='...'`) is read as one value. Before, only the first word was used and the rest silently became part of the objective.
- Flags typed on a phone work: curly quotes count as quotes, and a long dash right before a known flag name counts as `--`.
- A new line or tab after `add`, `edit`, `focus` or `sequence` no longer turns the whole text into a new goal that replaces the current one.
- `sequence` no longer splits at a `;` or new line inside quotes or a code fence.
- Objectives keep their quotes, line breaks and spacing as typed. Quotes are removed only when one pair wraps the whole objective. Code fence marks are still removed when setting a goal.
- When only background goals are left, `resume`, `pause` and `edit` say so and point to `/goal list` and `/goal focus <number>`.
- `/goal help` (also `--help` and `-h`) lists the commands and flags. Before, it replaced the current goal with "help".
- Plugin options that are misspelled or have an unusable value are named in one warning in OpenCode's log at startup, with the value used instead.
- `"true"` and `"false"` written as text are read as true and false, so `persistState: "false"` no longer writes files.
- An unrecognized `agentGoalAuthority` now means `"status"`, the stricter setting. Before, it gave agents full control.
- Cost limits below $1 are shown in full: `--max-cost 0.004` reads `$0.004`, not `$0.00`.
- An objective that is too long gets its own message instead of "Goal flags could not be parsed."
- Session titles no longer end in half an emoji.
- Docs: shorten the README to about 190 lines and move the details to a new reference page, `docs/reference.md`. The first screen now says that this plugin does not check completion by itself unless `completionAudit` is on, and that the built-in `/goal` of OpenCode 2.2.1 and later is stricter by default.
- Docs: correct the demo config for OpenCode 1 (`"../src/goal-plugin.js"`; the `file:../` form was not accepted), the statement that a model may act during a Plan-mode hold (tool calls are blocked in that turn), and the tested-models table, which now names the plugin version behind each run. The declarations explain the OpenCode 2 config form, and what happens when `completionAudit` meets `registerAgents: false` or an existing agent with the verifier's name.

## 0.11.4 — 2026-10-30

- On Windows, retry a claim read that fails with `EPERM`, `EACCES` or `EBUSY` with the same 10 ms to 160 ms backoff as claim renames and unlinks. Windows keeps a directory entry for a claim another handle still holds open after it was unlinked and refuses to open it until that handle closes, so two plugin instances racing to reclaim a stale lease could end with the loser failing on a permission error instead of reporting the lease as contended (seen once on `windows-latest` CI, `test/persistence-lease.test.js` "simultaneous stale observers cannot both acquire the replacement lease"). The test now names the loser's error when it fails.

## 0.11.3 — 2026-10-29

- Stop ledger recovery from bringing back replaced goals. Replacing a goal with `/goal <objective>`, `goal_set` or `/goal sequence` left no terminal ledger event, so after a truncated, corrupt or wrong-version `state.json` the old goal came back as a paused goal in `/goal list`. Replacements now record a `replaced` event, which recovery treats like `completed` and `cleared`. Ledgers written before this change keep the old behavior.
- Start a new ledger line when the last one was torn. A crash mid-append left a line without a newline, and the next event was appended onto it, so both were skipped as malformed and a later `cleared` or `completed` event could be lost.
- Report a ledger append as durable only when every byte was written. A short write used to count as success; the append now finishes the write or reports failure.
- Quarantine an invalid `state.json` as `state.json.corrupt.*` whenever it fails to load. It was kept only when the ledger rebuilt at least one goal; otherwise the next save overwrote it and the data was lost.
- On Windows, retry removing the persistence lease claim on release when the unlink fails with `EPERM`, `EACCES` or `EBUSY`, with the same 10 ms to 160 ms backoff as the 0.11.2 rename retry. One such failure left the instance's own claim behind, and because the owner process is always alive to itself, a same-process replacement after an OpenCode 2 location reload stayed passive until OpenCode restarted. A claim that stays locked past the retries still fails the release as before; other platforms are unchanged.
- Only affects users who set `auditorOptions.failurePolicy: "approve"`: a completion verifier whose prompt or permissions differ from the plugin's own `goal-verify` definition on OpenCode 2, or a verifier child session linked to a different parent session, was treated as an operational failure and auto-approved. These integrity failures now always reject; an unavailable API, missing child-session ID, provider error or timeout still follows the configured policy.
- Give the built-in completion verifier the whole completion claim, up to the 8000-character claim limit. It was cut to the last 1000 characters, so a structured `goal_complete` claim lost its summary and early criteria before the verifier saw it.
- Keep the recorded reason when a goal that is already stopped sees a later provider error, abort or rejected permission. A goal the assistant marked `[goal:blocked]` was relabelled `paused` with `provider error`, `user interrupted` or `permission rejected` when, for example, the turn the user spent resolving the blocker failed, so `/goal status` lost the blocker. User pauses and audit rejections were overwritten the same way.
- On OpenCode 2.2, find a goal session's existing child sessions again. 2.2 returns `session.list` as a page (`{ data, cursor }`), which the bridge did not unwrap, so `noContinueWhileChildrenActive` only saw children created while the current plugin instance was running and missed any that started before a reload. Earlier 2.0 hosts have no `session.list` in the plugin context and are unchanged.
- On OpenCode 2, release the `/goal` registration the plugin re-asserts over a shadowing config command when the plugin is unloaded, and skip the re-assertion if the plugin was unloaded while it was checking. Real hosts already scope plugin registrations to the plugin, so this only matters for embedders.
- Docs: on OpenCode 2 a `file:` plugin entry that points at `src/goal-plugin.js` is rejected (`configured plugin path must be a directory`) and, on 2.2.1 and later, the built-in `/goal` answers instead, so the README's local-development section and the demo now give the OpenCode 2 routes (`.opencode/plugins/<file>.js` or a packed tarball) next to the OpenCode 1 `file:` form. Restructure the README's first screen around the maintenance status, why the plugin existed and its engineering highlights, and correct the CI claim: Node 18–24 runs on Linux, with macOS and Windows covering the filesystem-sensitive tests. Retire the feature-request issue template and add maintenance notices to CONTRIBUTING and SECURITY.
- Docs: add a maintenance-status note. OpenCode 2.2.1 ships a built-in `/goal`; with default options this plugin takes over the command and the built-in does not run, and setting `commandName` keeps both (verified on a live 2.2.2 host). Record OpenCode 2.0.26 and 2.2.2 as verified hosts alongside 2.0.16.
- Docs: correct several claims that no longer matched the code. OpenCode 2 exposes 9 tools (not 11), the token budget is the peak context size including cache tokens, audit children are deleted on hosts with `session.remove`, per-session state lives under `state.json.sessions/`, the upgrade notes described 0.11.0 instead of the current release, `budgetWrapupRatio` applies to the token budget only, and `/goal stop` clears rather than pauses.
- Correct the comment on the lease liveness check, and the 0.11.1 entry's reasoning: signal 0 is only an existence check under Node and OpenCode's embedded Bun, including on Windows (verified on `windows-latest` for #81), so it never terminated the OpenCode service. Skipping it for the host's own process stays as a harmless shortcut.

## 0.11.2 — 2026-10-29

- On Windows, retry the atomic rename behind goal state and persistence lease saves when it fails with `EPERM`, `EACCES` or `EBUSY`, waiting 10 ms and doubling up to 160 ms (about 0.3 s at most). Windows refuses to rename over a file another process has open, such as antivirus, an indexer or anything reading `state.json`, and one such failure on the save before an auto-continue paused the goal with `continuation claim persistence failed` until a manual `/goal resume`. In a soak that made 3% of state renames fail this way, this cut paused goals from 8 to 0. A lock that outlasts the retries still fails closed as before; other platforms are unchanged.
- Bump the pinned `zod` dependency from 4.6.5 to 4.6.7 for [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5): earlier versions can exhaust memory while validating oversized constrained collections (#88).

## 0.11.1 — 2026-10-18

- On OpenCode 2, tell the model where the goal tools live. OpenCode 2's Code Mode offers plugin tools only inside the `execute` tool (as `tools.goal_status()` and so on), while the plugin's prompts name the tools bare, so some models called `goal_status` directly and reported the goal tools unavailable (#85). When a request offers `execute` and no direct goal tool, the system prompt now gets a one-line note pointing the model at `execute` and the Code Mode catalog. Verified on live OpenCode 2.0.16 and 2.0.31 hosts, with the package loaded from global config as in the report: the tools were always registered in the catalog.
- Never send a liveness signal to the host's own process when checking a persistence lease owner. On Windows, runtimes that emulate POSIX signals may treat `kill(pid, 0)` as a real termination, which matches reports of the OpenCode service dying silently with the plugin installed (#81).
- On OpenCode 2, tear down everything a partially failed `setup` already started (event subscription, timers, hook registrations, and the goal core with its persistence lease) instead of leaking it on every location boot.
- On Windows, treat `/` and `\` as the same separator when matching a location, so a reload with a differently spelled path retires the previous instance instead of running beside it.
- Fix completion audits always failing on OpenCode 2.0.26. That host appends a `browser` deny rule to every agent, and the verifier ownership check compared permissions by exact JSON, so it rejected the plugin's own `goal-verify` agent and every completion was rejected. The check now accepts extra host-added deny rules, which only narrow access, and still rejects any changed, missing, reordered, allow or ask rule. Verified against live 2.0.16 and 2.0.26 hosts, including the foreign-verifier rejection mode.
- When the auditor's prompt fails and no verdict reached the transcript, report `auditor prompt failed: <reason>` instead of the misleading "no single clear final-line verdict".

## 0.11.0 — 2026-09-30

- Normalize directory separators with a linear scan, preventing adversarial location strings from causing regular-expression backtracking.
- Keep live persistence owners authoritative regardless of claim age. On OpenCode 2 location reloads, explicitly dispose the previous same-process plugin instance before initializing its replacement; do not steal a live claim on a timer.
- Fail closed when an OpenCode 2 agent switch fails or the completion verifier's identity/permissions differ from the owned definition. Revoke previously confirmed audit readiness on config conflicts, wait for the child execution before reading its verdict, and map child removal when the host exposes it.
- Make Windows-path case assertions platform-aware while preserving POSIX location isolation.
- Make the release contracts pass under npm 12 on machines whose `~/.npmrc`
  sets `allow-scripts`: `npm run` re-exports that entry as environment config,
  which npm 12 rejects with `EALLOWSCRIPTS` when the child install also passes
  `--ignore-scripts`, so the type, packed-host, and packed-tool contracts now
  strip script-policy `npm_config_*` keys from the environment they hand to
  child npm. The same three scripts also normalize npm 12's `pack --json`
  output (keyed by package name instead of a bare array): the packed-host and
  packed-tool contracts accepted only the array shape and failed at the
  install step, and the type contract crashed in its final success log even
  after both `tsc` passes because it still indexed the raw result. All three
  contracts now pass locally (`type contract passed (NodeNext + Bundler;
  opencode-goal-plugin-0.11.0.tgz)`, `packed host contract passed`,
  `packed tool contract passed … 11 tools`).
- Extend the live OpenCode 2.0.16 verification of the OpenCode 2 adapter and
  record it in `docs/compatibility.md`: command ownership over a legacy config
  `command.goal` entry on a cold boot (the plugin's framed control result is
  the admitted turn and the config template text never reaches the model), a
  full goal run to completion through `goal_complete` on a live provider, the
  auto-continue loop (two `<goal_continuation>` prompts with a live
  `<progress_budget>` countdown before the talk-only stall gate paused the
  goal), the session-title status indicator, agent registration with system
  prompts and translated permission rules, and the plugin-options precedence
  rule for a package listed in both user-level and project config.

- Add OpenCode 2 support. The default export now carries a `setup` entrypoint next to `server`: OpenCode 1 keeps reading `id` + `server` (the V1 hook map), OpenCode 2 reads `id` + `setup` and ignores `server`, so one package serves both lines and `engines.opencode` widens from `>=1.17.15 <2` to `>=1.17.15`. The new `src/v2-bridge.js` adapts OpenCode 2's plugin context onto the existing V1 hook contract instead of forking the workflow, so the goal core (state machine, persistence lease, budgets, ledger, tool surface) is unchanged: `session.hook("prompt")` drives `chat.message`, two `session.hook("context")` registrations drive `chat.params` and the system block, `session.hook("compaction")` drives `experimental.session.compacting`, `tool.hook("execute.before")` keeps the throw-to-block contract, `tool.transform`/`agent.transform` replace the `tool` map and `config` hook (Zod v4 passes through as Standard Schema, V1 agent permission/tool maps translate to ordered V2 rules with both spellings of renamed actions), `command.transform` registers `/goal` and submits the routed control result as the prompt itself, and `event.subscribe()` normalizes the V2 stream back to the V1 event shapes (`session.execution.succeeded` → `session.idle`, `…failed` → `session.error`, `…interrupted` → abort, `session.compaction.ended` → `session.compacted`, `session.step.ended` → `message.updated`, `session.agent/model.selected` → `session.updated`). Because V2 messages carry no `parentID`, it is derived from transcript order and from the last admitted prompt; because `session.create` has no `parentID` field, the completion auditor's child records the parent link in session metadata; V2 step failures are not treated as terminal (V2 retries them) and terminal errors come from `session.execution.failed`; V2 has no `client.app.log`, so advisory diagnostics use the existing console fallback; and V2 has no post-compaction auto-continue, so `experimental.compaction.autocontinue` needs no replacement. `test/v2-bridge.test.js` pins every mapping, the session-client contract, and an end-to-end `/goal set` command turn that creates a goal instead of being read as user input.
- Register the slash command so OpenCode 2's config ordering cannot shadow it. OpenCode 2 registers config `command`/`commands` entries *after* user plugins, which would let a legacy `command.goal` entry override the plugin's handler; the bridge re-asserts its registration after activation (retriggered by `command.updated`/`config.updated`) and warns if a foreign definition still owns the name. A config `command` entry is now required only on OpenCode 1 — OpenCode 2 users should drop it.
- Verify OpenCode 2.0.16 against a real host: plugin load to `state: active` through both a package spec and a local `.opencode/plugins/*.js` entry, the `/goal` command listed by `GET /api/command`, and the native `goal`/`goal-verify` agents present in `GET /api/agent`. `docs/compatibility.md` now records the supported surface, the full hook mapping, the divergences above, and the current validation boundaries. A configured plugin *directory* that contains a `package.json` is resolved by name@version into OpenCode's npm cache, so a local checkout loads only through `.opencode/plugins/<file>.js`.

- On OpenCode 2, stop exposing the V1 tool aliases `get_goal` and `set_goal`, which duplicate `goal_status` and `goal_set`. Two spellings of one operation led a model to invent `get_goal_status` right after a goal was set. `get_goal_history`, `update_goal` and `clear_goal` have no canonical twin and stay; OpenCode 1 is unchanged.
- Invalidate pending completion approvals when the objective changes, and give auditors isolated goal snapshots so an old verdict cannot complete a newly edited goal.
- Apply the planning-only agent hold to every work command, including add, sequence, resume and focus, and to goal creation/resume tools. Preserve routed first-turn protection when the host reports its agent after the command hook.
- Reject contradictory completion check results, invalid exit codes, excessive per-criterion evidence and structured evidence that exceeds the completion budget.
- Return structured failures from canonical goal creation when validation fails, including invalid budgets, while preserving legacy tool messages.
- Honor the configured SDK shape in the built-in completion verifier's create, prompt, timeout abort and cleanup calls.
- Fix persistence lease acquisition on filesystems that cap timestamps at 2038. New compatibility guards use a representable timestamp, existing 2100 guards remain valid, and expiring guards fail closed.
- Keep ordinary chat available when goal leases encounter unsupported hard links (including `ENOSYS`), unsafe lease paths, or an unusable guard timestamp. Goal controls return `persistence_unavailable` with recovery guidance; migration failures release the session lease before entering passive mode.

## 0.10.0 — 2026-09-06

- Fix the plan-mode guard failing open on the first command of a session. OpenCode runs `command.execute.before` before any chat hook for the turn and its `Session` record carries no `agent` field, so the session-record fallback introduced in 0.9.0 could never learn the agent for a `/goal <objective>` sent as a fresh session's first turn: the goal started live and the routed text told the model to begin work. The routed turn itself carries the agent, so `chat.message` now re-evaluates the planning-only restriction for the goal that command created and, when the agent is restricted, holds the goal (`plan agent active`, budget preserved), rewrites the turn as a read-only control turn, and blocks tools for it. Reproduced, and verified fixed, against live OpenCode 1.18.25 and 1.18.29 over the HTTP `command` API with `agent: "plan"` and a `goal` command that does not pin an agent; the case where an earlier turn had already reported the agent was unaffected. Note that OpenCode runs a command under its configured `agent` when one is set (`cmd.agent ?? input.agent`), so with the README's `"agent": "build"` the `/goal` turn executes as `build` and a hold can only come from a previously reported planning-only agent; the README's plan-mode section now spells this out. Pinned by a new mutation-contract entry.
- Fix the `sessionTitleStatus` indicator leaving a stale `▶` running line on the session after the goal completed. Completion archives the goal, and the title sync returned early with no live goal, so the last running render stayed until `/goal clear`. A completed goal now renders as `✅ <objective> · N turns · <elapsed> · <tokens>`; `/goal clear` still restores the captured original title. Reproduced against live OpenCode 1.18.25 and 1.18.29.
- Treat a fenced ```` ```span``` ```` in `/goal` arguments as literal objective text: double-dash tokens inside it are no longer parsed as goal flags (previously `/goal run pytest --maxfail=1` rejected the command with `Unsupported flag: --maxfail`), a fence is never consumed as a flag value, and the backticks are stripped from the stored objective. Ported from [@NiklasTR](https://github.com/NiklasTR)'s fork.
- Add a cost cap: the `maxCostUsd` plugin option and `--max-cost` per-goal flag pause a goal, with the usual final wrap-up prompt, once the cumulative API cost OpenCode reports for the session reaches the cap (`stopReason: max cost reached ($X.XX)`). `/goal status` shows `Cost budget: $spent/$cap`, the continuation `<progress_budget>` carries `cost_remaining_usd`, the near-limit warning fires within 10% of the cap, and the `goal_set`/`set_goal` tools accept `maxCostUsd`. An unknown provider cost never trips the cap and a single response may overshoot it; `/goal resume` opens a fresh window. Idea and first implementation by [@NiklasTR](https://github.com/NiklasTR).
- Add `agentGoalAuthority`. The default `"full"` is unchanged; `"status"` keeps the agent-facing tools to reporting: `goal_set`/`set_goal` refuse to replace an active goal (returned as an `agent_authority` failure envelope on the canonical tool), `update_goal` refuses objective changes, and `clear_goal` refuses to clear, so a model can no longer rewrite the objective the user gave it. Completing, blocking, pausing, resuming, and creating a goal when none is live remain allowed. Prompted by [@felores](https://github.com/felores)'s fork, which removed those abilities outright.
- Make the `simultaneous stale observers` lease test deterministic: attach its settle handler before the barriers so an early loser's rejection is never reported as unhandled, and never wait at a barrier for an acquirer that already settled. This was the known-flaky Windows CI test; it also failed locally under load.
- Update the bundled `zod` dependency from 4.4.3 to 4.5.4 and the CodeQL action to v4.37.9 (supersedes dependabot #60 and #69).
- Rewrite the install docs around how OpenCode actually loads plugins. `npm install` was never needed; the config entry is what installs the package. More importantly, OpenCode resolves an unpinned `"opencode-goal-plugin"` to `@latest` once, caches it under `~/.cache/opencode/packages/opencode-goal-plugin@latest/`, and never re-resolves while that directory exists, so users who followed the old instructions are frozen on whichever version they first installed. The README now pins the version, documents the upgrade path (bump the pin, or delete the cached directory), mentions `opencode plugin <name>@<version>`, and notes that a `file://` checkout needs its `node_modules`. `npx opencode-goal-plugin` (the bundled verify script) warns when OpenCode's unpinned cache lags the package. Also documents `ledgerFilePath` and adds an OpenCode 1.18.29 compatibility row from a deterministic-provider canary.

## 0.9.0 — 2026-08-29

- Add plan-mode safety: a goal set while a planning-only agent is active is recorded but held instead of starting, with stop reason `plan agent active`, its budget preserved, and a read-only control turn that tells the model not to begin work. Auto-continue already paused when the session switched to Plan; this closes the creation path, where the goal previously started and ran the loop before any idle occurred. The active agent is read from the host's execution context with a fallback to the session record, which matters because `command.execute.before` runs before `chat.message`/`chat.params` — without the fallback the restriction failed open on the first command in a session. Configurable via `restrictedAgents` (default `["plan"]`) and `allowGoalExecutionFromPlan` (default `false`); the default-on behavior is pinned by the mutation contract. Note the restriction stops the goal loop, not the single routed command turn, which OpenCode does not fully intercept.
- Add an opt-in session-title status indicator (`sessionTitleStatus`), mirroring live goal status — state icon, objective, turns, elapsed, and tokens — into the OpenCode session title so unattended runs show a continuous heartbeat. The original title is captured before the first overwrite and restored by `/goal clear`; unchanged renders skip the API call, and update failures are logged at debug level without interrupting the goal loop. The indicator refreshes on commands and on idle/compaction/interruption events but never on the `message.updated` events that stream during a turn, keeping API round-trips out of the response path. Status lines written by a previous process are recognized as the plugin's own, so a restart followed by `/goal clear` cannot promote stale goal status to the session's permanent title.
- Verify both features against a live OpenCode 1.18.25 TUI, not only unit and contract tests: a goal set under Plan records `stopped: true` with zero auto-continues, and the status indicator renders in the session title.
- Document OpenCode 2 status explicitly: unsupported and untested, with the existing dual-shape session adapter noted and a concrete checklist of what a supported claim would require. Records that this plugin is server-only, so its configuration lives entirely in `opencode.json` on any OpenCode line.

## 0.8.2 — 2026-08-21

- Harden the post-compaction goal continuation guard introduced in
  [#58](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/58). Building on
  the epoch-guard groundwork contributed by
  [@harryzhou2000](https://github.com/harryzhou2000), the stalled-compaction
  circuit breaker no longer misfires on two conditions that OpenCode produces in
  practice:
  - A re-delivered `session.compacted` event no longer counts as a second
    compaction. Real OpenCode compaction events carry only a `sessionID` (no
    identity field), so identity-based deduplication could never fire against a
    live host; a duplicate host delivery could therefore trip the two-strike
    breaker and abort the session. Re-deliveries are now recognized by the
    absence of any message activity since the previous compaction.
  - A `[goal:complete]` or `[goal:blocked]` reported on the assistant turn that
    a compaction retains as its continuation source is now honored instead of
    being suppressed, so a finished goal is archived rather than driven for one
    more redundant continuation.
- Remove a productive-turn detection branch that inspected message parts on the
  `message.updated` event. That event never carries parts (they arrive on
  `message.part.updated`, which the plugin does not observe), so the check was
  inert; the stalled-compaction breaker resets on assistant output-token
  progress, which a tool-using turn also produces.

## 0.8.1 — 2026-08-07

- Fix goal auto-continue stalling after session compaction: a continuation
  claim for a pre-compaction source turn could match the still-visible tail
  assistant message after compaction and suppress the post-compaction
  continuation until the user nudged the goal. The claim is now invalidated on
  `session.compacted`, so the loop resumes on the next idle. Contributed by
  [@harryzhou2000](https://github.com/harryzhou2000) in
  [#58](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/58).
- Update the bundled `zod` dependency from 4.1.8 to 4.4.3.

## 0.8.0 — 2026-08-06

Both new options in this release were contributed by
[@harryzhou2000](https://github.com/harryzhou2000) in
[#53](https://github.com/william-ricchiuti/OpenCode-goal-plugin/pull/53).

- Add `noInterruptOnUserMessage` plugin option. When `true`, a new human message steers an active goal — the loop keeps running and the message is included in the next continuation — instead of pausing it with `stopReason: "user intervention"`. The pause-on-intervention default is unchanged.
- Add `noContinueWhileChildrenActive` plugin option. When `true`, auto-continue is deferred while the session has active child sessions (subagents, background tasks), so the goal loop does not prompt the orchestrator over work a child is already doing; the goal stays running and continues on a later idle once the children finish. A child counts as active only while the host reports a non-idle status for it. Each deferral episode records a `deferred` history event and a status line so `/goal status` distinguishes "waiting on a subagent" from a hung loop. A deferred goal is re-driven by the child's own idle event, since a parent that is already idle emits no event of its own while a child runs. Hosts that cannot report children/status, and sessions with more concurrent children than the plugin can track, fail open and log once per plugin instance.

## 0.7.0 — 2026-08-02

- Make `/goal status` add explicit `State:` and `Completion audit:` lines without changing its existing `Active goal:` header; make `/goal list` report `active`, `paused`, or `blocked` and preserve the reason for stopped focused goals. Completion audit reporting distinguishes the evidence gate, built-in independent verifier, and custom completion auditor.
- Add bounded, transition-only lifecycle notices through OpenCode's structured log and TUI toast, with independent `lifecycleMessages` and `lifecycleMessenger` controls. Delivery is advisory, does not create model turns, and does not announce routine idle/checkpoint activity. Completion/block uses the audit-result message when `auditMessages` is enabled and one lifecycle fallback only when it is disabled.
- Harden lifecycle persistence around the new feedback path: failed completion writes cannot resurrect an older goal over newer session state, blocked ledger events repair a lagging snapshot with their concrete reason, and clear operations disclose when neither snapshot nor ledger recorded the deletion durably.

## 0.6.8 — 2026-08-02

- Serialize fresh-namespace migration-marker publication across concurrent processes so Windows does not reject competing first-start renames with `EPERM`.
- Keep a second OpenCode process usable when it opens a session whose goal-state shard is already leased: ordinary chat and unrelated tools remain available, while goal commands and tools fail safely without reading, changing, or prompting from that session's goal state. After the owner exits, the next explicit goal command or tool retries ownership and reloads any active goal paused. Lease contention is now typed and owner metadata is sanitized; unrelated filesystem failures still fail closed.
- Harden the single-writer lease with immutable per-owner claims so delayed publication, simultaneous stale reclaim, and concurrent release cannot remove a replacement owner's lease. A complete compatibility guard is published atomically with no replacement, preventing old/current startup races; legacy, incomplete, tampered, or unsupported lease layouts fail closed for explicit manual recovery. Owner reads remain bounded and symlink-safe, slow passive command guards keep blocking tools until an authenticated new boundary, delayed control errors cannot pause a newer goal run, takeover retains Plan/model execution context, and advisory host logging cannot stall loading or disposal.

## 0.6.7 — 2026-08-01

- Fix `/goal` routing on OpenCode 1.17.15 and 1.18.10 by replacing the host-retained prompt parts in place, authenticating each resolved command turn (including host-expanded file attachments), framing control results with direct reporting instructions, blocking tools during those reporting turns, and excluding control responses from goal completion and progress analysis. Unreadable command attachments now become read-only error reports and pause safely without losing command provenance.
- Register all 11 agent-facing goal tools in a standard clean install through the package's direct Zod dependency; a separate optional `@opencode-ai/plugin` install is no longer required.

## 0.6.6 — 2026-07-29

- Shard persisted goal state and lifecycle ledgers by hashed OpenCode session ID so independent sessions can run concurrently in one project. Keep same-session single-writer leases, lazy session loading, crash recovery, and safe migration of aggregate, legacy, and XDG state.

## 0.6.5 — 2026-07-12

- Make `/goal sequence` the canonical ordered multi-goal command, retain the previous command and mode spelling as input-only compatibility aliases, correct the public auditor snapshot mode type to `"normal" | "ordered"`, and align README archive and compatibility claims with verified behavior.

## 0.6.4 — 2026-07-12

- Re-check session status and recent messages after an auto-continue cooldown, pause immediately for human intervention, Plan-agent switches, permission rejection, aborts, and provider errors, and abort an accepted continuation when the user takes control.
- Persist one continuation claim per goal execution epoch and source assistant turn to prevent sequential duplicate idle events, while preserving the initiating agent, model, and variant on every continuation prompt.

## 0.6.3 — 2026-07-11

- Clarify the textual completion protocol so models keep evidence and completion on consecutive plain-text lines instead of wrapping markers in Markdown or separating them with blank lines.

## 0.6.2 — 2026-07-11

- Keep paused, blocked, and crash-recovered goals inert in model turns with a stopped-goal system guard, and enforce status/history/list/pause/clear control turns as read-only through the host's tool-execution hook so routed command text cannot mutate or resurrect work.
- Add installed-package TypeScript and full tool-surface contracts, critical mutation testing, generated lifecycle-model testing, Linux/macOS/Windows filesystem CI, CodeQL, dependency updates, and a verified release workflow.
- Preserve multi-goal creation order when a paused goal resumes; execution epochs rotate through `runId` while the public `goalId` remains stable.
- Document the supported compatibility surface, release integrity process, and private vulnerability reporting path.

## 0.6.1 — 2026-07-10

- Default-deny verifier tools except read/glob/grep, and fail closed unless the owned verifier agent registers successfully.
- Require exact final-line audit verdicts and adjacent bounded completion evidence to prevent quoted-marker false approvals.
- Prevent mutating SDK shape retries, validate child-session ancestry, and make auditor timeout independent of a hanging abort.
- Move context-budget reset to the successful `session.compacted` event and prevent ordered goals from reusing a prior goal's completion message.
- Drain accepted persistence writes before disposal, suppress late disposed-instance writes, and re-check goal identity after asynchronous audits/announcements.
- Improve persistence recovery with bounded hostile-state parsing, cross-session-safe ledger identities, multi-goal snapshots, archive restoration, corrupt-state quarantine, stale malformed-lock recovery, symlink-safe ledger appends, and exclusive one-project legacy migration with preserved backups.
- Fail closed when neither terminal state nor ledger can be persisted; keep the goal paused instead of claiming archival.
- Preserve paused time for queued/backgrounded goals, expose an opt-out for the tool-free heuristic, honor host `tokens.total`, and improve multi-step usage/cost availability accounting.
- Add conditional TypeScript export mappings, an OpenCode engine range, honest auditor/visibility documentation, and cache-safe near-limit continuation warnings.

## 0.6.0 — 2026-07-10

> Adds canonical structured goal tools, native goal and read-only verifier agents, fail-closed completion verification, safer OpenCode SDK compatibility, bounded persistence, and stronger lifecycle isolation. Existing command workflows and legacy tool aliases remain supported.

- Add canonical typed goal tools alongside backward-compatible aliases and structured completion claims.
- Register collision-safe goal and verifier agents; completion auditing now requires an owned, distinct verifier identity with edit and shell permissions denied.
- Fail closed on verifier errors/timeouts and abort timed-out child sessions when the host supports cancellation.
- Isolate runtime state per workspace, suppress stale asynchronous continuations, handle abort/dispose races, and coalesce duplicate idle events.
- Add an exclusive persistence lease so two OpenCode processes cannot silently overwrite one workspace state file.
- Bound goal-definition inputs and rotate the sensitive lifecycle ledger using configurable size/retention ceilings.
- Add normalized usage diagnostics, compact continuation prompts, a 100-point behavior benchmark, and packed-tarball host-contract verification.
- Include provider documentation and the reproducible demo in the npm package; declare all public hooks.

## 0.5.0 — 2026-07-08

- Replace the single-line "Compatibility snapshot" in the README with an OpenCode version compatibility table, manually verified via `tmux` + the OpenCode TUI against the persisted state file for each provider/model combination.
- Add `docs/providers.md`, a provider/model compatibility guide covering evidence-gated marker-compliance behavior for `opencode-go/qwen3.7-plus`, `opencode-go/glm-5.2`, and `deepseek/deepseek-chat` (manually verified via the OpenCode TUI against real provider credentials on OpenCode 1.17.15), plus a step-by-step guide for testing new models.
- Add a reproducible `demo/` directory: a minimal Node project with a deliberately buggy `add()` function, a test that catches it, and an `opencode.json` wired to the local plugin source. Verified end-to-end via the OpenCode TUI.
- Scope `npm test`/`npm run test:coverage` to `test/*.test.js` explicitly, since Node's test runner otherwise recursively discovers `demo/test/*.test.js` too, which would fail the root suite whenever the demo's deliberate bug is (correctly) unfixed.
- **Fix project-local state persistence to actually use the active session's directory.** `GoalPlugin` previously ignored the `directory` field OpenCode passes in its `PluginInput`, so the default `.opencode/goals/state.json` path resolved against the Node process's own `process.cwd()` instead. This works fine for a one-shot CLI invocation, but silently breaks when OpenCode runs as a persistent server/daemon serving multiple projects: `process.cwd()` stays wherever the server booted, not the active session's project. Confirmed live via the OpenCode TUI — a goal set in a project directory never persisted to disk at all. `GoalPlugin` now reads `directory` from its `PluginInput` and uses it as the default `cwd` for state-path resolution (an explicit `cwd` plugin option, mainly for tests, still takes precedence).
- Add Node 24 to the CI matrix, a weekly scheduled CI run (Mondays 08:00 UTC) to catch upstream drift, a `test:coverage` step, and npm/CI/tests/license badges to the README.
- Add GitHub issue templates for bug reports (OpenCode version, provider/model, Node version, relevant plugin options, repro steps) and feature requests (problem solved, scope fit against the current multi-goal/audit feature set).
- Add an Examples section to the README with copy-pasteable `/goal` commands: common workflows, success criteria/constraints/budget shorthand, and an ordered (sisyphus) sequence.
- Add a Comparison section to the README benchmarking `/goal` support, auto-continue, per-goal overrides, no-progress/no-tool-call detection, safety limits, history, persistence, multi-goal/sisyphus sequences, evidence-gated completion, the optional completion auditor, budget wrap-up, and license against Claude Code and Codex.
- Add `npm run verify` / `npx opencode-goal-plugin` installation verification command (`scripts/verify.mjs`). Checks Node >= 18, the plugin module shape, that all 4 hooks (`command.execute.before`, `event`, `experimental.chat.system.transform`, `experimental.compaction.autocontinue`) register, and that `/goal status`/`/goal set` work — entirely via mock clients, with zero model calls.
- Add TypeScript declarations (`index.d.ts`) covering the full current `GoalPluginOptions` surface — budgets, persistence/ledger paths, `commandName`/`registerCommand`/`registerTools`, and the completion-audit options (`completionAudit`, `auditor`, `auditorOptions`, `auditMessages`, `auditMessenger`) — plus the plugin's hook map and default export. `package.json`'s `types` field points at it.
- Warn when `/goal <condition>` replaces the focused goal instead of silently discarding it. The response now leads with `⚠️ Replacing active goal: "<old condition>"` and points at `/goal add <condition>` as the non-destructive alternative that backgrounds the current goal instead.

## 0.4.7 — 2026-06-29

### Bug fixes (low-severity cleanups)

- **Dead `if (goal.goalId !== previousGoalId)` conditional removed from both resume paths.** `resetGoalBudget` always rotates `goalId` via `randomUUID()`, so the conditional was always `true`. The misleading branch could never be taken, masking the intent (unconditional registry re-key on resume). Both the agent-tool `updateGoal {status: "resumed"}` path and the `/goal resume` command path are now unconditional.
- **`noToolCallTurns` no longer stales on null-assistant idles.** When `messages()` returns no assistant message (only a user turn), `latestAssistant` is `null` and `latestHasToolCall` is `false`. Previously the counter incremented unconditionally; a user-only idle turn could push the goal toward a no-tool-call pause even though the model hadn't spoken. The reset condition now includes `|| !latestAssistant`, matching the intent of the stall detector.
- **`noProgressTurns` no longer stales on null-assistant idles.** Same scenario as above: when `latestOutputTokens === null` and there is no assistant message, the counter now resets instead of incrementing, consistent with the gate's purpose of detecting stalled model output.
- **Updated ledger-durability comment near `pushHistory("completed")`.** The previous comment implied the ledger was the primary recovery mechanism. The corrected comment clarifies that ledger write failures are silent (bare `catch`), and that a present state file always takes precedence over the ledger — making the ledger relevant only when the state file is absent.
- **`buildAgentToolHandlers` accepts a `persistTerminalState` option.** Terminal state transitions (`status='complete'` and `clearGoal`) now call `persistTerminalState` if provided, falling back to the regular `persist` function. The `GoalPlugin` factory passes its own `persistTerminalState` closure through, so agent-triggered completions and clears get the same durable flush semantics as the event-handler paths.

## 0.4.6 — 2026-06-29

### Bug fixes (counters, compaction, and auditor)

- **`noToolCallTurns` is now independent of `noProgressTurns`.** On a turn that qualifies for the noProgress stall gate (low output, no tool call, stalled text), the noToolCall counter no longer also increments. Without this guard, the effective grace window was `min(noProgress, noToolCall)` rather than two independent limits — a configured higher `noProgressTurnsBeforePause` threshold was silently overridden by the lower `noToolCallTurnsBeforePause`.
- **`formatFailures` is now incremented when the stall gate fires and returns early.** Stall detection previously returned before the format-failure accumulator could run. A model that repeatedly emitted bare `[goal:complete]` with low output triggered the stall gate rather than accumulating toward the `maxPromptFailures` cap; the cap was permanently unreachable because `/goal resume` reset `formatFailures` to zero each time. The counter now increments inside the stall-gate early-return path when `completionUnverified` or `blockerUnstated` is true.
- **Budget-wrapup state is persisted before the wrapup prompt is sent.** Previously `budgetWrapupSent = true` and `stopped = true` were set in memory but not persisted before `promptAsync`. A crash during the prompt would result in `budgetWrapupSent: false` in the state file and a duplicate wrapup on the next resume cycle. The fix adds `pushHistory("budget-wrapup")` + `persist()` before the prompt call, mirroring the hard-limit path.
- **`TOOL_PART_TYPES` now covers raw provider part type names.** Some OpenCode adapters forward the provider's original message part shape without normalizing to `"tool"`. Added `"tool_use"`, `"function_call"`, and `"tool-call"` to the set so `messageHasToolCall` (and both stall gates) correctly recognize tool-using turns from non-normalized adapters.
- **Approved completion that is lost while the auditor is in flight now produces an announcement.** If the goal is cleared or replaced while a completion auditor runs, and the auditor returns `approved: true`, the plugin now announces "completion was approved but the goal was modified while the audit ran — completion not recorded." Previously the approved result was silently discarded with no visible trace.
- **`buildCompactionContext` is now deterministic.** The function previously called `Date.now()` to compute elapsed seconds, so two calls during the same compaction event produced different strings, busting the prefix cache from that byte position. The elapsed time is now derived from `goal.lastContinueAt` (set during each persist cycle), making the output stable and matching the function's own claim of being "reconstructed deterministically from the plugin's persisted goal record."

## 0.4.5 — 2026-06-29

### Bug fixes (input validation + counter correctness)

- **`set_goal` now validates budget arguments and mode.** Previously `set_goal({maxTurns: 0})` silently used the global default; a typo in `mode` silently became `"normal"`. Both now return explicit errors, matching the `/goal` command's validation behavior.
- **`update_goal` cannot combine an objective update with `status='complete'` in the same call.** The completion would be archived under a condition that was never executed, falsifying the audit trail. The tool now requires two separate calls: first update the objective, then mark complete after the revised work is done.
- **`update_goal {status: 'resumed'}` on a running goal returns an error.** The slash-command path rejected this; the agent tool path silently reset all budget counters — turnCount, totalTokens, startedAt, etc. — on a goal that never stopped, enabling indefinite budget circumvention. The agent tool now rejects the call when the goal is not stopped.
- **`/goal edit` and `update_goal` objective updates now reset `formatFailures` to 0.** The edit paths already reset `noProgressTurns` and `noToolCallTurns` but omitted `formatFailures`. A goal with accumulated format-failure violations had less tolerance than a freshly-resumed goal after an objective change.
- **`/goal <condition>` replace command now clears `sessionOrdered`.** The agent `setGoal` path called `sessionOrdered.delete()` on replacement, but the slash-command path did not. A user replacing a sisyphus sequence with a standalone goal would get unexpected auto-promotion of the sequence's remaining goals after the replacement completed.
- **`set_goal` and `update_goal` tool result strings now escape XML metacharacters.** The `goal.condition` is stored raw (for use by `buildGoalBlock`/`buildContinueMessage`), but the tool result returned to the model now calls `escapeGoalText` to prevent XML metacharacters from breaking tool-result boundaries in XML-serialized formats.
- **`promptFailures` decrements by 1 on a successful prompt instead of resetting to 0.** This mirrors the `formatFailures` fix: an alternating error/success pattern previously bypassed the circuit-breaker cap indefinitely. Decrementing allows gradual recovery while still accumulating toward the cap over time.

## 0.4.4 — 2026-06-29

### Bug fixes (state machine + injection prevention)

- **`escapeGoalText` now neutralizes role-like tag openings.** The previous `STRUCTURAL_TAGS` set only covered plugin-defined tags. Tags like `<system>`, `<assistant>`, `<human>`, `<anthropic>`, `<claude>`, `<context>`, `<instructions>`, and `<prompt>` could survive unescaped in compacted system messages, creating second-order injection opportunities where model output captured by `recordCheckpoint` re-appeared as an elevated-privilege block after compaction.
- **`update_goal` objective update no longer un-stops a stopped goal.** Calling `update_goal({objective: "…"})` previously cleared `goal.stopped` and `goal.stopReason`, silently resurrecting a goal that was audit-rejected, user-paused, or blocked for any reason. Objective updates now preserve the stopped state; only an explicit `status: "resumed"` call resets it.
- **`/goal clear` and agent `clearGoal` now delete all backgrounded goals.** Previously only the focused goal was removed from the session registry (`cleanupGoal` → `removeSessionGoal`). Background goals added via `/goal add` remained alive and would promote themselves to focused on restart. Both clear paths now call `sessionGoals.delete(sessionID)` first, wiping the entire per-session goal map.
- **`formatFailures` decrements by 1 on a clean turn instead of resetting to 0.** A reset-to-zero on every non-violation turn allowed an alternating bad/good/bad pattern to bypass the consecutive-failure cap indefinitely. Decrementing by 1 means repeated violations accumulate toward the cap even when interspersed with good turns.
- **`update_goal {status: "blocked"}` requires a non-empty `blocker` argument.** The event-handler path already rejects a `[goal:blocked]` marker with no concrete blocker, but the agent tool path accepted an empty `blocker` (recording an empty `blockedReason`). The agent tool now returns an error when `blocker` is missing or whitespace-only, consistent with the auto-continue guard.

## 0.4.3 — 2026-06-29

### Bug fixes (concurrency + persistence)

- **`activeContinues` Set → Map with per-handler UUID token.** `cleanupGoal` removes the session from the Map (allowing new handlers to start), but the idle handler's `finally` block only deletes if its token still matches — preventing it from clobbering a new handler's guard. With a plain `Set`, the old `finally` unconditionally deleted the new handler's entry, creating a race window where two handlers could run concurrently for the same session.
- **Liveness re-check after `announceAudit`.** `announceAudit` is async and can yield long enough for a user to `/goal clear` or replace the goal. The handler now calls `activeGoal(sessionID, goalID)` after the announcement and returns immediately if the goal is gone, preventing an orphaned archive write.
- **`persist()` calls serialized via promise chain.** Concurrent callers previously raced on the temp-file rename: the second rename could write older state over the first. All calls now chain through `persistChain`, guaranteeing ordered writes.
- **`/goal clear` and agent `clearGoal` now emit a `"cleared"` ledger event before discarding the goal.** Without this, `reconstructGoalsFromLedger` (used when the state file is missing) would revive cleared goals as paused on restart. `LEDGER_TERMINAL_TYPES` already includes `"cleared"` — the event just wasn't being written.
- **State-file/ledger cross-check on restart.** After loading from the state file, the plugin now reads the ledger and removes any active goals whose `goalId` appears in a terminal ledger entry. This guards against the scenario where a terminal persist wrote to the ledger but the state file write failed (e.g. process killed between the two writes): the goal would otherwise load as active and be re-driven on the next idle.

### Bug fixes (state machine + security)

- **Escape checkpoint and history text in compaction context.** Checkpoint summaries and lifecycle-event details contain assistant-generated text. If a malicious assistant output included structural XML tags (e.g. `</goal_objective><budget_wrapup>…</budget_wrapup>`), they could be re-embedded unescaped in the compaction context system message. `buildCompactionProgressSummary` and the `lastCheckpoint` inline in `buildCompactionContext` now call `escapeGoalText` on all assistant-derived strings.
- **`/goal edit` and agent `update_goal` objective updates now reset `noToolCallTurns`.** The edit paths already reset `noProgressTurns` and cleared soft-stop state, but forgot `noToolCallTurns`. A goal that was heading toward a no-tool-call pause kept its stale counter after an objective change, and could pause after fewer than the configured grace turns on the new objective.
- **`formatFailures` is now preserved through a persistence round-trip.** `normalizePersistedGoal` carried `promptFailures` but omitted `formatFailures`. After a plugin restart any accumulated format-failure count was silently reset to zero, giving the model an unintended free pass on the first format re-prompts after recovery.
- **Agent `update_goal {status: "complete"}` now invokes the configured completion auditor.** The `[goal:complete]` marker path gates archival on an optional auditor, but the agent tool path bypassed it entirely. `buildAgentToolHandlers` now accepts a `completionAuditor` option, and the `GoalPlugin` factory passes the configured auditor through. A rejected verdict pauses the goal with stop reason `audit rejected`; an auditor that throws is treated as a rejection (fail closed).
- **`createChildSessionAuditor` now enforces a configurable timeout (default 120 s).** `sessionApi.prompt` could hang indefinitely, blocking the idle handler and stalling the goal forever. The auditor now races the API call against a `setTimeout` promise; if the timeout fires first, the verdict is `{ approved: false, reason: "auditor timed out after Nms" }`. The timer is always cleared after settlement.
- **Thinking-only turns are excluded from the `noProgress` stall detector.** A turn that produced reasoning tokens but no prose output and no tool calls was treated as stalled by `lowOutputLooksStalled` (prose output tokens = 0 < threshold). The new `latestHasThinkingTokens` check (`tokens.reasoning > 0`) excludes such turns from the stall gate, preventing false pauses on extended-thinking models that reason before acting.

## 0.4.2 — 2026-06-29

### Bug fixes

- **Guard against stale `message.updated` re-deliveries re-inflating `totalTokens` after `/goal resume`.** After `/goal resume`, OpenCode replays the streaming `message.updated` event for the last assistant message. Previously `resetGoalBudget` deleted those message IDs from `seenTokens`, so the replayed event looked new and added its tokens to the freshly-zeroed counter — incorrectly inflating the resumed goal's token total from the first turn. Fix: `resetGoalBudget` no longer deletes IDs from `seenTokens`. The `message.updated` handler now skips any message whose ID is already in `seenTokens` but is absent from the current `goal.messageIDs` (i.e. belongs to a prior budget epoch), so stale re-deliveries are silently ignored.
- **Guard against stale `message.updated` re-deliveries inflating a replacement goal's `totalTokens`.** When a goal is replaced via `/goal <new>`, the old goal's `cleanupGoal` path previously deleted its message IDs from `seenTokens`. If OpenCode then re-delivered a streaming event for one of those old IDs (e.g. a buffered duplicate), the new goal object had no record of it, so the guard could not fire and the event inflated the new goal's counter. Fix: `cleanupGoal` also leaves `seenTokens` entries in place. Entries accumulate across the process lifetime (O(turns × messages_per_turn)) and are cleared in bulk by `clearRuntimeState` on teardown.
- **Reset `totalTokens` to zero after session compaction.** `totalTokens` is tracked with `Math.max` semantics (peak context size), so it never decreases on its own. A goal that crossed the 80 % budget-wrapup threshold before compaction would permanently remain above it even after the context shrank to a fraction of its prior size. Fix: the `experimental.session.compacting` hook now resets `totalTokens = 0` and rotates `messageIDs` into `priorMessageIDs` after injecting the compaction context, then calls `persist()`. Post-compaction turns re-establish the token baseline from scratch.

## 0.4.1 — 2026-06-29

### Bug fixes

- **Fix provider prefix cache invalidation caused by volatile limit warnings in system prompt (#14).** `experimental.chat.system.transform` was calling `buildLimitWarning`, which appends a string containing `Date.now()`-derived `remainingMs` and a per-turn `remainingTokens` counter. Once any warning threshold was crossed (default: 25 000 tokens remaining, ≤ 3 turns left, ≤ 60 s left), the system prompt changed on every provider request — including tool-call sub-requests mid-turn — invalidating the prefix cache from byte 0 each time. On a 200 k-context thinking model consuming 20–30 k reasoning tokens/turn, this triggered O(turns × tool_calls × context_size) cache misses instead of O(1), causing the ~$12/8 min cost spike reported in issue #13. Fix: `buildLimitWarning` is removed from `system.transform`; the system prompt is now byte-stable for the full lifetime of a goal. Limit warnings continue to reach the model on every continuation turn via `buildContinueMessage`, which already included them.
- **Cap consecutive format-validation re-prompts (#15).** A model that repeatedly omitted `[goal:evidence]` on a `[goal:complete]` marker, or omitted a concrete blocker on `[goal:blocked]`, was re-prompted indefinitely: the existing `promptFailures` counter only incremented on network/protocol errors. Added a separate `formatFailures` counter that increments on each `completionUnverified` or `blockerUnstated` re-prompt and resets on a valid response. After `maxPromptFailures` consecutive format failures the goal pauses with stop reason `format validation failures` and a descriptive status message; `/goal resume` retries.
- **Exclude tool-calling turns from the noProgress stall detector (#16).** `lowOutputLooksStalled` could fire on a reasoning-heavy model doing a pure tool call (small prose output, reasoning tokens only): `latestText` is empty and `latestOutputTokens` is below the 50-token threshold, matching the stall condition. Added `!latestHasToolCall` to `lowOutputLooksStalled` so a turn that invoked any tool is never counted as stalled regardless of prose output. `latestHasToolCall` is now hoisted above both the `noProgress` and `noToolCall` blocks so both gates share the same computation.

## 0.4.0 — 2026-06-21

- **Expose agent-facing goal tools (`get_goal`, `get_goal_history`, `set_goal`, `update_goal`, `clear_goal`)** when the host provides `@opencode-ai/plugin` (a new *optional* peer dependency, loaded via a cached dynamic import so the zero-runtime-dependency posture is preserved). `set_goal` is constrained by its description to explicit user requests (so the agent does not set goals on its own); it accepts optional `maxTurns` / `maxTokens` / `maxDurationMs` overrides plus `successCriteria` / `constraints` / `mode`. `update_goal` supports objective edits and `complete` / `blocked` / `paused` / `resumed` transitions (with `evidence` / `blocker`). Tools create, replace, and clear goals through the **multi-goal registry** (the same `buildGoalState` → `registerSessionGoal` → `focusGoal` path the `/goal` command uses), so tool-created goals persist, appear in `/goal list`, and are driven by the idle handler; `complete` archives with evidence and auto-promotes the next goal in an ordered (sisyphus) sequence. Registration is skipped gracefully when the package is absent or with `registerTools: false`. New `buildAgentToolHandlers` / `buildAgentTools` / `agentToolSessionID` helpers. _(This is the work the 0.3.0 changelog mistakenly listed as already shipped; it is now actually implemented and adapted to the current multi-goal architecture.)_
- **Fix a goal-registry leak when resuming.** `resetGoalBudget` rotates a goal's `goalId`, but the multi-goal registry is keyed by `goalId`, so resuming and then clearing/replacing left a stale entry behind (visible in `/goal list` and persisted). Both the `/goal resume` command path and the agent `update_goal {status:"resumed"}` path now re-key the registry to the new id (the focused pointer holds the same object). Regression test added for the command path.

## 0.3.0 — 2026-06-14

> A large feature release. Stronger completion integrity (evidence gate, optional auditor, visible audit messages), durable lifecycle ledger with state reconstruction, multiple goals per session with focus and ordered sisyphus sequences, richer goal schema, more auto-continue guardrails, project-local state with migration, a deterministic compaction summary, and release-workflow groundwork. All changes are additive and backward-compatible; older state files load unchanged.

### Completion integrity & audit

- **Require evidence to complete a goal and a concrete blocker to block one.** A `[goal:complete]` marker is now only honored when the assistant also supplies a non-empty `[goal:evidence] <summary>` line (on or before the completion marker); a `[goal:blocked]` is only honored when a concrete blocker is stated on the line before it. An unsubstantiated `[goal:complete]` or `[goal:blocked]` is rejected (not recorded / does not stop the goal) and the plugin sends a corrective continuation prompt demanding the missing evidence or blocker. The accepted evidence is stored on the result and shown in `/goal status` / `/goal history`. New `extractCompletionEvidence` helper, an `<evidence_required>` structural tag (added to the injection-escaping set), and continuation/system/compaction/creation prompts all updated to instruct the evidence requirement.
- **Add an optional separate completion auditor that verifies before archival.** When a completion auditor is configured, a `[goal:complete]` (with evidence) is verified before the goal is archived: on approval it archives as achieved, on rejection the goal is *restored* (paused with stop reason `audit rejected` and the reason surfaced) rather than archived. Enable the built-in auditor — which spawns an independent OpenCode child session that replies `[audit:approved]`/`[audit:rejected]` — with `completionAudit: true`, or supply a custom `auditor({ goal, sessionID, latestText }) => { approved, reason }` (takes precedence). In this release, the built-in child-session auditor approved when the session API was unavailable; later releases changed operational failures to reject by default. A custom auditor that throws is treated as a rejection. New `parseAuditVerdict` / `buildAuditPrompt` / `createChildSessionAuditor` helpers. Off by default.
- **Announce completion/blocker audits with visible messages instead of silent background work.** When the assistant marks a goal complete or blocked, the plugin emits an audit-start and an audit-result message (e.g. "Auditing goal completion…" → "Audit result: completion accepted — goal archived"). Delivery defaults to OpenCode's structured log (`client.app.log`) and is pluggable via an `auditMessenger(sessionID, text)` option or disable-able with `auditMessages: false`. New `defaultAuditMessenger` helper.

### Durability

- **Add an append-only JSONL lifecycle ledger with state reconstruction, and fail-closed terminal-state persistence.** Every lifecycle event (`pushHistory`) is also appended as one JSON line to `<stateFile>.ledger.jsonl` (synchronous, owner-only `0600`). Because in-memory history is capped, the ledger is the durable record: when the main state file is missing on startup, the plugin reconstructs still-active (non-`completed`/`cleared`) goals from the ledger and reloads them paused (new `reconstructed` load status). Terminal events are written to the ledger before the main state write, so a goal's terminal outcome survives a failed state write (fail-closed); `persistState` now returns success/failure and a failed terminal persist is logged at error level. Tied to `persistState`. New `appendLedgerLine` / `readLedgerEntries` / `reconstructGoalsFromLedger` helpers.
- **Build the compaction summary deterministically from the persisted goal record.** `buildCompactionContext` folds in a reproducible progress summary — recent checkpoints and lifecycle events — derived from the goal's persisted `checkpoints`/`history` (new `buildCompactionProgressSummary` helper) rather than chat memory, and labels it as such.

### Auto-continue guardrails

- **Pause auto-continue on repeated tool-free continuation turns (no-tool-call gate).** Complementing the low-output no-progress check, the plugin tracks continuation turns whose assistant message has no tool calls (OpenCode `tool` / `subtask` parts) and, after `noToolCallTurnsBeforePause` consecutive such turns (default `2`), pauses with stop reason `no tool calls` to guard against self-chat loops. A tool-using turn resets the counter. Configurable via the `noToolCallTurnsBeforePause` option and `--no-tool-turns <n>` flag. New `messageHasToolCall` helper.
- **Pause auto-continue when a real user message arrives ("latest instruction wins").** The idle handler detects a genuine human message that arrived after the plugin's most recent continuation and pauses the goal (stop reason `user intervention`) instead of talking over the user; `/goal resume` hands control back. Plugin-generated continuation prompts (user-role messages framed in `<goal_continuation>`) are ignored, and detection requires `turnCount > 0` plus a visible plugin continuation so the first idle and scrolled-out sessions are never misread. New `isPluginContinuationMessage` / `userInterventionDetected` helpers.

### Multiple goals

- **Support multiple goals per session with `/goal add`, `/goal list`, and `/goal focus`.** A session can hold several live goals via a new `sessionGoals` registry; `goalStates` continues to track the single *focused* goal the idle handler drives. `/goal <condition>` replaces the focused goal; `/goal add <condition>` backgrounds the current goal and focuses a new one (only the focused goal auto-continues). `/goal list` shows numbered live goals plus a per-session archive of completed/cleared goals, and `/goal focus <number|id>` switches the active goal (numeric refs are index-only). Focus is tracked per session and persisted (state files gain a per-goal `focused` flag and an `archives` array; older single-goal files load with their goal focused). New `buildGoalState` / `formatGoalList` / session-registry helpers.
- **Add `/goal sisyphus` ordered goal sequences.** `/goal sisyphus <obj 1>; <obj 2>; …` sets up a strict execution sequence: the first objective is focused and the rest queued, and when the focused goal completes the plugin auto-promotes the next until the sequence is exhausted. The ordered flag is tracked per session, shown in `/goal list`, persisted (`orderedSessions`), and cleared by `/goal clear`. New `promoteNextOrderedGoal` helper.

### Schema & command UX

- **Add success-criteria, constraints/non-goals, and mode to the goal schema.** A goal can carry `successCriteria` (`--success`), `constraints` (`--constraints` / `--non-goals`), and a `mode` of `normal` or `ordered` (`--mode`, `sisyphus` alias). These thread through state, persistence, the injected goal block (escaped, new `success_criteria` / `constraints` structural tags), creation output, and `/goal status`. New `normalizeMode` helper.
- **Add an inline `--budget <n>` flag** on the create command — a shorthand for the context-token limit accepting a plain integer or `k`/`m` suffix (e.g. `--budget 100k`). New `parseTokenBudget` helper.
- **Make the slash command configurable (`commandName`) and optional (`registerCommand`).** `commandName` (default `goal`, leading slash tolerated) lets the plugin own e.g. `/objective`, with all user-facing hints following the configured name; `registerCommand: false` skips installing the command hook entirely. New `normalizeCommandOptions` helper.

### Storage, tools & packaging

- **Default goal state to a project-local path, with an env override and migration fallbacks.** State resolves as `stateFilePath` option → `OPENCODE_GOAL_STATE_PATH` env var → project-local `<cwd>/.opencode/goals/state.json` (previously `~/.opencode-goal-plugin/state.json`). When the default path is empty, the plugin migrates forward on first load from the legacy home path and the XDG path, then writes project-local. Explicit option/env paths are literal with no fallback; a present-but-corrupt primary is preserved. New `resolveStateFilePath` / `xdgStateFilePath` / `legacyStateFilePaths` helpers. Home-based fallback paths resolve from an injectable `env.HOME` (falling back to `os.homedir()`), making path resolution deterministic across platforms — `os.homedir()` ignores `$HOME` on macOS.
- _**Correction (2026-06-21):** an earlier version of this entry claimed agent-facing goal tools shipped in 0.3.0. They did not — the work was on an unmerged branch (`wr/agent-tools`) and was never included in the 0.3.0 release. The feature now ships; see the **0.4.0** section above._
- **Release automation note.** Development included a proposed npm Trusted Publishing workflow, but `.github/workflows/publish.yml` was not part of the final release history and is not present in the current repository. Releases therefore remain manual unless a separately reviewed publishing workflow is added. No package is published solely by the CI workflow documented in this repository.

## 0.2.0 — 2026-06-14

- **Add `/goal edit <new objective>`.** Revise the active goal's objective in place while preserving its turn/token/time budget and lifecycle history. Any pause/blocked state is cleared and `noProgressTurns` resets so the revised goal can continue; a goal already at a hard limit re-pauses on the next idle (use `/goal resume` for a fresh budget window). Ported from prevalentWare/opencode-goal-plugin's `update_goal_objective` tool, adapted to the marker-based command model.
- **Preserve the goal across session compaction.** A new `experimental.session.compacting` hook injects the goal objective, status, budget usage, elapsed time, and latest checkpoint into the compaction context so a compaction no longer drops the goal thread mid-run. Ported from prevalentWare/opencode-goal-plugin's `compactionContext` injection.
- **Disable generic post-compaction auto-continue while a goal is active.** A new `experimental.compaction.autocontinue` hook sets `enabled = false` whenever an active (non-stopped) goal is present, so OpenCode's native post-compaction continuation does not race the plugin's own idle-triggered continuation. Paused/stopped goals leave the native behavior untouched. Ported from prevalentWare/opencode-goal-plugin.

## 0.1.14 — 2026-06-12

- **Count cached context tokens in the budget.** `totalTokensForMessage` now includes `tokens.cache.read` / `cache.write` alongside `input + output + reasoning`. On providers with prompt caching (e.g. Anthropic) most of the conversation context arrives as cache reads with a tiny `input`, so the prior estimate undercounted the context window and the token budget / wrap-up could effectively never trigger.
- **Honor `/goal pause` issued mid-handler.** The post-await re-checks in the idle handler now use a new `activeGoal` helper that treats a `stopped` goal as inactive, so a pause sent while messages are being fetched or during the cooldown no longer lets one more auto-continue slip through. Adds a regression test.
- **Harden `escapeGoalText` against forged opening tags.** In addition to escaping closing tags, the plugin now neutralizes opening forms of its own structural tags (`<budget_wrapup>`, `<next_step>`, `<completion_audit>`, `<goal_objective>`, `<goal_continuation>`, `<progress_budget>`), closing a prompt-injection path where goal text could mimic elevated-instruction blocks. Non-structural tag-like text (e.g. `<div>`) is left untouched.
- **Stop the smoke test from touching real state.** `scripts/smoke-command-hook.mjs` now runs with `persistState: false`, so `npm run smoke` can no longer read or overwrite `~/.opencode-goal-plugin/state.json`.
- Document the `warnTurnsRemaining` / `warnDurationMsRemaining` / `warnTokensRemaining` options in the README.

## 0.1.13 — 2026-06-11

> Fixes a significant token-tracking bug where the reported token count could be 5–10× higher than what OpenCode displays, making budgets appear exhausted far sooner than expected.

- **Fix token tracking to use context window size instead of cumulative API consumption.** Each `message.updated` event carries `input + output + reasoning` tokens where `input` already includes the full conversation context. Accumulating deltas across messages re-counted prior turns every time, inflating the total. The plugin now uses `Math.max` across all message updates so `totalTokens` reflects the peak context window size — matching what OpenCode reports.
- Rename `tracked_tokens_used` / `tracked_tokens_remaining` → `context_tokens_used` / `context_tokens_remaining` in continuation prompts.
- Rename `Tokens:` → `Context tokens:` in status and result displays.
- Rename `tracked token limit` / `tracked token budget` → `context token limit` / `context token budget` in all user-facing messages.
- Add regression test verifying that multi-message token tracking no longer accumulates across turns.

## 0.1.12 — 2026-06-08

- Harden `escapeGoalText` to escape all XML closing tags (`</` → `<\\/`) instead of only `</goal_objective>`, closing a prompt-injection path where user-supplied goal text could break structural framing in the continuation message.
- Add unit tests for `outputTokensForMessage`, `budgetWrapupNeeded`, `getSessionID`, `stopReason`, `normalizeOptions` boundary inputs (zero, negative, NaN, null, `budgetWrapupRatio` at 0 and 1), and `escapeGoalText` covering all structural tags.

## 0.1.11 — 2026-06-04

- Add `npm run smoke`, a package-export smoke test that exercises the `/goal` command hook without invoking a model.
- Run CI across Node 18, 20, and 22, and wire the package-entry smoke test into the workflow.
- Harden persisted-state loading with schema validation and explicit skipping of malformed goal/result entries.
- Make hook handling more defensive around message payload shapes and `system` block normalization.
- Expand docs around compatibility, release checks, smoke testing, and security reporting fallback.

## 0.1.10 — 2026-05-30

- Fix `experimental.chat.system.transform` to merge the goal continuation block into the primary system entry instead of pushing a separate one. Prevents `"System message must be at the beginning."` errors on strict-template backends (Qwen on vLLM, several Llama.cpp/Mistral templates). See issue #1.

## 0.1.9 — 2026-05-18

> This release makes the goal plugin much more reliable for real unattended use. Goals now persist across restarts, recover in a safe paused state, expose better status/history visibility, and use smarter no-progress detection to avoid premature stalls. It also hardens persistence with atomic writes, stricter file permissions, and regression tests around corrupt or missing state.

- Persist active goals and recent results to `~/.opencode-goal-plugin/state.json` by default, with recovered goals loaded in a paused state.
- Add `/goal history` plus richer `/goal status` output with recent checkpoint and suggested-next-action hints.
- Replace one-shot low-output pausing with a configurable consecutive-stall grace window via `noProgressTurnsBeforePause` / `--no-progress-turns`.
- Expand tests to cover history output, persistence recovery, repeated-stall pausing, and changing short assistant updates.

## 0.1.8 — 2026-05-18

- Harden `--max-minutes` fallback arithmetic when mixed with millisecond duration overrides.
- Clarify plugin-default config merging and goal-text trust guidance.

## 0.1.7 — 2026-05-18

- Accept bare final-line `goal:complete` and `goal:blocked` markers in addition to canonical bracketed markers, matching observed model output during smoke testing.

## 0.1.6 — 2026-05-18

- Add `/goal pause` plus clear aliases (`stop`, `off`, `reset`, `none`, `cancel`).
- Preserve the last achieved goal in `/goal status` after `[goal:complete]`.
- Make `/goal resume` restart the same objective with a fresh local budget after pause, blocker, no-progress pause, prompt failures, or limit stops.
- Pause goals after repeated auto-continue prompt failures instead of retrying indefinitely.
- Use OpenCode structured app logging when available, with console logging as a fallback.

## 0.1.5 — 2026-05-18

- Change default `maxDurationMs` from 5 minutes to 15 minutes so the turn limit is the binding safety brake at typical LLM latency (30–90 s/turn).
- Rewrite README: clearer structure, limits table with effective-turn-count and token-budget notes, per-goal flags table, updated default values in config examples.

## 0.1.4 — 2026-05-18

- Fix `parseGoalArguments` to reject flags-as-values and dangling flags (e.g. `/goal fix tests --max-turns --max-tokens 50000` no longer corrupts the condition or silently swallows flags).
- Fix `/goal resume` to no-op when the goal is already running instead of resetting `lastContinueAt`.
- Fix `experimental.chat.system.transform` to strip the trailing newline from the system block when no limit warnings apply, matching `buildContinueMessage` behavior.
- Remove live `seenTokens`/`seenOutputTokens` Map references from `testInternals`.
- Update OpenCode command examples to use `$ARGUMENTS`.
- Clarify OpenCode compatibility, in-memory goal lifetime, token-budget limits, and manual smoke testing.
- Add CI, contribution, and security policy files.
- Track assistant output progress separately from broad token-budget accounting.
- Expand test coverage: `--max-duration-ms` flag, dangling/adjacent flags, `promptAsync` error path, thrown-error recovery, `[goal:complete]` state cleanup, already-sent wrapup silent stop, multi-session isolation, `formatStatus` shape, and command no-active-goal paths.

## 0.1.3

- Add structured continuation prompts with goal framing, budget context, and completion-audit instructions.
- Wrap goal text as user-provided task data in `<goal_objective>` tags.
- Use UUID goal IDs for stale-update protection.
- Pause auto-continue after near-zero-output turns.
- Add budget wrap-up prompts near the tracked token limit.
- Store blocked reasons for `/goal status`.
- Track `lastProgressAt` and no-progress turn count in status.
- Add `/goal resume` for stopped in-memory goals.

## 0.1.2

- Fix package entrypoints for OpenCode package resolution.
- Export the plugin using OpenCode's v1 plugin module shape.
- Add `session.status` idle handling alongside deprecated `session.idle`.
- Tighten completion marker matching to final-line markers only.
- Add stale-goal checks around awaited idle-handler work.
- Make system prompt injection idempotent.
- Add tests for marker matching, option parsing, idle handling, and clear-during-idle behavior.

## 0.1.1

- Add configurable safety limits and per-goal overrides.
- Add cooldown and near-limit warnings.
- Clean up tracked message token entries when goals are cleared.

## 0.1.0

- Initial experimental marker-based `/goal` plugin.
