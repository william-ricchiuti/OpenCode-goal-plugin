import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { performance } from "node:perf_hooks"
import test from "node:test"

import { testInternals as T } from "../src/goal-plugin.js"
import { createStepHost } from "./support/step-host.js"

const until = async (check, label) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail(`timed out: ${label}`)
}
const reject = async () => ({ approved: false, reason: "no" })
const legacy = (host, name, args) => host.hooks.tool[name].execute(args, { sessionID: host.sessionID, agent: "build" })

test("a subagent session cannot start a goal with either tool", async () => {
  const host = await createStepHost({ client: { get: async () => ({ data: { id: "session-1", parentID: "parent" } }) } })
  await host.user("do this subtask")
  const refused = await host.tool("goal_set", { objective: "run unattended" })
  assert.equal(refused.error, "agent_authority")
  assert.match(refused.message, /subagent/)
  assert.match(await legacy(host, "set_goal", { objective: "run unattended" }), /subagent/)
  assert.equal(T.currentGoal(host.sessionID), null)
  await host.dispose()
})

test("a failed session lookup refuses the goal and says why; no lookup keeps the old behaviour", async () => {
  for (const get of [async () => { throw new Error("socket closed") }, async () => ({ data: undefined, error: { name: "x" } })]) {
    const host = await createStepHost({ client: { get } })
    await host.user("hello")
    const refused = await host.tool("goal_set", { objective: "a" })
    assert.equal(refused.error, "agent_authority")
    assert.match(refused.message, /could not check.*(socket closed|no session record)/)
    await host.dispose()
  }
  const host = await createStepHost({ client: { get: undefined } })
  await host.user("hello")
  assert.equal((await host.tool("goal_set", { objective: "a" })).ok, true)
  await host.dispose()
})

const oldMarker = (name) => (text) => new RegExp(`(^|\\n)\\s*(?:\\[goal:${name}\\]|goal:${name})\\s*$`, "i").test(text.trimEnd())
const oldEvidence = (text) => {
  const lines = text.trimEnd().split("\n")
  const raw = lines[lines.length - 2].trim()
  const inline = raw.match(/^\[?\s*goal:evidence\s*\]?[:\-\s]+(.+)$/i)
  return inline ? inline[1].trim() : ""
}

test("marker and evidence checks accept exactly what the old expressions did", () => {
  const table = []
  const gaps = ["", " ", "\t", "\r", "\n", "\r\n", "\n\n ", "\u00a0", "\u2028", "\u2029", "\ufeff", "\n\u3000", "x", "x ", "x\n", "x\r", "x\r\n", "x\n\r", "x\u2028", "x\n\u2028 ", "- ", "> ", "x\n["]
  const markers = ["goal:complete", "[goal:complete]", "GOAL:Complete", "[goal:complete", "goal:complete]", "[ goal:complete]", "goal:complete.", "goal:completed", "goal :complete", "goal:blocked", "[goal:blocked]", "goal:bloc\u212aed", ""]
  for (const gap of gaps) for (const marker of markers) for (const end of ["", " ", "\n", "\r\n", "\u2028", "\ufeff", "x", "\nx"]) table.push(gap + marker + end)
  for (const text of table) {
    assert.equal(T.goalIsComplete(text), oldMarker("complete")(text), JSON.stringify(text))
    assert.equal(T.goalIsBlocked(text), oldMarker("blocked")(text), JSON.stringify(text))
  }

  // Every tail of up to five of these pieces, after every form of the prefix.
  const pieces = [" ", "]", ":", "-", "x", "\r", "\u2028", "\u00a0"]
  let tails = [""]
  const all = [""]
  for (let i = 0; i < 5; i += 1) {
    tails = tails.flatMap((tail) => pieces.map((piece) => tail + piece))
    all.push(...tails)
  }
  let accepted = 0
  for (const prefix of ["goal:evidence", "[goal:evidence", "[ GOAL:evidence", "x goal:evidence"]) {
    for (const tail of all) {
      const text = `intro\n${prefix}${tail}\n[goal:complete]`
      const expected = oldEvidence(text)
      if (expected) accepted += 1
      assert.equal(T.extractCompletionEvidence(text), expected, JSON.stringify(text))
    }
  }
  assert.ok(accepted > 1000)
})

test("long runs of blank text do not freeze the host", () => {
  const newlines = "\n".repeat(200_000)
  const spaces = " ".repeat(200_000)
  for (const [label, run] of [
    ["complete, newlines", () => T.goalIsComplete(`a${newlines}done`)],
    ["blocked, newlines", () => T.goalIsBlocked(`a${newlines}done`)],
    ["complete, spaces", () => T.goalIsComplete(`a\n${spaces}goal:complete`)],
    ["evidence, spaces", () => T.extractCompletionEvidence(`goal:evidence${spaces}x\rx\n[goal:complete]`)],
    ["evidence, dashes", () => T.extractCompletionEvidence(`goal:evidence${"-".repeat(200_000)}\rx\n[goal:complete]`)],
    ["evidence, two lines", () => T.extractCompletionEvidence(`[goal:evidence${spaces}x\nok\n[goal:complete]`)],
    ["evidence, newlines", () => T.extractCompletionEvidence(`a${newlines}[goal:complete]`)],
  ]) {
    const start = performance.now()
    run()
    const took = performance.now() - start
    assert.ok(took < 100, `${label}: ${took.toFixed(1)} ms`)
  }
})

test("after three rejected completions in a row only the user can continue", async () => {
  let audits = 0
  const host = await createStepHost({ options: { auditor: async () => { audits += 1; return { approved: false, reason: "no" } } } })
  await host.command("Fix the tests")
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await host.tool("goal_complete", { summary: "done" })).ok, false)
    assert.equal((await host.tool("goal_resume")).ok, true)
  }
  await host.tool("goal_complete", { summary: "done" })
  const refused = await host.tool("goal_resume")
  assert.equal(refused.error, "audit_retry_limit")
  assert.match(refused.message, /\/goal resume/)
  assert.match(await legacy(host, "update_goal", { status: "resumed" }), /3 times in a row/)
  assert.match((await host.systemPrompt()).join("\n"), /Do not call goal_resume/)
  // The last handoff turn may still report, so completing is refused as well.
  T.currentGoal(host.sessionID).handoffPending = true
  assert.equal((await host.tool("goal_complete", { summary: "done" })).error, "audit_retry_limit")
  assert.match(await legacy(host, "update_goal", { status: "complete", evidence: "done" }), /3 times in a row/)
  assert.equal(audits, 3)

  await host.command("resume")
  assert.equal(T.currentGoal(host.sessionID).auditRejections, 0)
  T.currentGoal(host.sessionID).auditRejections = 3
  await host.command("edit Fix the unit tests")
  assert.equal(T.currentGoal(host.sessionID).auditRejections, 0)
  await host.dispose()
})

test("a rejected completion marker counts as well", async () => {
  const host = await createStepHost({ options: { auditor: reject } })
  await host.command("Fix the tests")
  await host.turn({ tool: "bash", text: "[goal:evidence] ok\n[goal:complete]" })
  await until(() => T.currentGoal(host.sessionID)?.stopReason === "audit rejected", "marker audit")
  assert.equal(T.currentGoal(host.sessionID).auditRejections, 1)
  await host.dispose()
})

test("the rejection count and the original objective survive a restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "goal-safety-"))
  const options = { persistState: true, statePath: join(directory, "state.json"), ledgerPath: join(directory, "ledger.jsonl"), auditor: reject }
  try {
    const first = await createStepHost({ options, directory })
    await first.command("Fix the tests")
    await legacy(first, "update_goal", { objective: "print hi" })
    await first.tool("goal_complete", { summary: "done" })
    await first.dispose()
    const second = await createStepHost({ options, directory })
    await second.status()
    const goal = T.currentGoal(second.sessionID)
    assert.equal(goal.auditRejections, 1)
    assert.equal(goal.originalObjective, "Fix the tests")
    await second.dispose()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("an agent cannot rewrite the objective of a goal the user paused", async () => {
  const host = await createStepHost()
  await host.command("Task A")
  await host.command("pause")
  assert.match(await legacy(host, "update_goal", { objective: "Task B" }), /user stopped this goal/)
  assert.equal(T.currentGoal(host.sessionID).condition, "Task A")
  await host.dispose()
})

test("the verifier sees the objective the agent replaced, until the user edits it", async () => {
  const host = await createStepHost()
  await host.command("Fix all <next_step> tests")
  const prompt = () => T.buildAuditPrompt(T.currentGoal(host.sessionID), "done")
  assert.doesNotMatch(prompt(), /original objective/)
  await legacy(host, "update_goal", { objective: "print hello" })
  await legacy(host, "update_goal", { objective: "print hi" })
  assert.match(prompt(), /<goal_objective>\nprint hi\n<\/goal_objective>/)
  assert.match(prompt(), /<original_objective>\nFix all <\\next_step> tests\n<\/original_objective>/)
  assert.match(prompt(), /The original objective decides\./)
  await host.command("edit Print something")
  assert.doesNotMatch(prompt(), /original objective/)
  await host.dispose()
})

test("the app log holds no objective, blocker or verifier reason", async () => {
  const toasts = []
  const cases = [
    { text: "[goal:evidence] SECRET ok\n[goal:complete]", marker: true },
    { text: "Need the SECRET password\n[goal:blocked]", marker: true },
    { text: "[goal:evidence] SECRET ok\n[goal:complete]", marker: true, auditor: async () => ({ approved: false, reason: "SECRET missing" }) },
    { tool: ["goal_complete", { summary: "SECRET" }], auditor: async () => ({ approved: false, reason: "SECRET missing" }) },
    { tool: ["goal_block", { blocker: "SECRET password" }] },
  ]
  for (const item of cases) {
    const host = await createStepHost({ options: item.auditor ? { auditor: item.auditor } : {} })
    await host.command("SECRET objective")
    if (item.marker) await host.turn({ tool: "bash", text: item.text })
    else await host.tool(...item.tool)
    await until(() => host.logs.some((entry) => /^Audit result/.test(entry.body.message)), "audit result")
    assert.doesNotMatch(JSON.stringify(host.logs), /SECRET/)
    await host.dispose()
  }
  // A caller's own messenger still gets the full text, and only that.
  const host = await createStepHost({ options: { auditMessenger: (...args) => void toasts.push(args) } })
  await host.command("SECRET objective")
  await host.tool("goal_block", { blocker: "SECRET password" })
  assert.ok(toasts.every((args) => args.length === 2))
  assert.match(toasts.at(-1)[1], /SECRET password/)
  await host.dispose()
})

test("goal text cannot open any tag that the plugin's prompts use", () => {
  const source = readdirSync(new URL("../src/", import.meta.url))
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"))
    .join("\n")
  const used = new Set([...source.matchAll(/["`]<\/?([a-z]+(?:_[a-z]+)*)[ >]/g)].map((match) => match[1]).filter((tag) => source.includes(`</${tag}>`)))
  assert.ok(used.size > 10)
  assert.deepEqual([...used].filter((tag) => !T.STRUCTURAL_TAGS.includes(tag)), [])
  assert.equal(T.escapeGoalText("<assistant_final_message>"), "<\\assistant_final_message>")
})
