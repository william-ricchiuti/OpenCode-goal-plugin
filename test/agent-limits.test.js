import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { testInternals } from "../src/goal-plugin.js"
import { createHostState, toV1Event } from "../src/v2-bridge.js"
import { createStepHost } from "./support/step-host.js"

async function hostFor(t, options) {
  const host = await createStepHost(options)
  t.after(() => host.dispose())
  return host
}

const work = [{ tool: "edit" }, { text: "One more module done." }]

for (const agentGoalAuthority of ["full", "status"]) {
  test(`an agent cannot resume past a turn limit (authority: ${agentGoalAuthority})`, async (t) => {
    const host = await hostFor(t, { options: { agentGoalAuthority } })
    await host.command("refactor every module --max-turns 2")
    for (let i = 0; i < 8; i += 1) {
      await host.turn(...work)
      const resumed = await host.tool("goal_resume")
      if (resumed.ok) assert.fail("goal_resume reopened a used budget")
    }

    // Two auto-continues, then the one wrap-up prompt.
    assert.equal(host.prompts.length, 3)
    assert.equal((await host.tool("goal_resume")).error, "limit_reached")
    assert.match(await host.status(), /Auto-continues sent: 2\/2/)
  })
}

test("pausing and resuming by tool keeps the turns and cost already used", async (t) => {
  const host = await hostFor(t)
  await host.command("refactor every module --max-turns 5 --max-cost 1")
  for (let i = 0; i < 12; i += 1) {
    await host.turn({ tool: "edit", cost: 0.05 }, { text: `Module ${i} done.` })
    await host.tool("goal_pause")
    await host.tool("goal_resume")
  }

  assert.equal(host.prompts.length, 5)
  assert.equal((await host.tool("goal_resume")).error, "limit_reached")
  const spent = Number((await host.status()).match(/Cost budget: \$([\d.]+)\/\$1\.00/)[1])
  assert.ok(spent >= 0.25, `cost was reset to ${spent}`)
})

test("a cost limit binds the agent too", async (t) => {
  const host = await hostFor(t)
  await host.command("refactor every module --max-cost 1")
  await host.turn({ tool: "edit", cost: 1.2 }, { text: "Done with one." })

  const refused = await host.tool("goal_resume")
  assert.equal(refused.error, "limit_reached")
  assert.match(refused.message, /max cost reached/)
})

test("an agent cannot undo the user's pause, even when it paused first", async (t) => {
  for (const agentPausesFirst of [false, true]) {
    const host = await hostFor(t)
    await host.command("ship it")
    if (agentPausesFirst) await host.tool("goal_pause")
    await host.command("pause")
    await host.user("what does this file do?")

    assert.equal((await host.tool("goal_resume")).error, "held_by_user")
    assert.match((await host.systemPrompt())[0], /Do not call goal_resume/)
    // Relabelling the stop does not get around it either.
    await host.tool("goal_block", { blocker: "waiting for a decision" })
    assert.equal((await host.tool("goal_resume")).error, "held_by_user")

    await host.command("resume")
    assert.match(await host.status(), /State: active/)
    await host.tool("goal_pause")
    assert.equal((await host.tool("goal_resume")).ok, true, "a user resume clears the hold")
  }
})

test("Esc and a rejected permission hold the goal like a pause", async (t) => {
  const interrupted = await hostFor(t)
  await interrupted.command("ship it")
  await interrupted.event("session.error", { error: { name: "MessageAbortedError", message: "aborted" } })
  assert.equal((await interrupted.tool("goal_resume")).error, "held_by_user")

  const rejected = await hostFor(t)
  await rejected.command("ship it")
  await rejected.event("permission.replied", { reply: "reject" })
  assert.equal((await rejected.tool("goal_resume")).error, "held_by_user")
})

test("a refused resume does not apply the objective sent with it", async (t) => {
  const host = await hostFor(t)
  await host.command("ship it")
  await host.command("pause")
  await host.user("hello")
  const reply = await host.hooks.tool.update_goal.execute(
    { objective: "something easier", status: "resumed" },
    { sessionID: host.sessionID },
  )
  assert.match(reply, /The user stopped this goal/)
  assert.match(await host.status(), /Active goal: ship it/)
})

test("the user's pause still holds after a restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "goal-hold-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const first = await createStepHost({ directory, options: { persistState: true } })
  await first.command("ship it")
  await first.command("pause")
  await first.dispose()

  const second = await hostFor(t, { directory, options: { persistState: true } })
  await second.user("hello again")
  assert.equal((await second.tool("goal_resume")).error, "held_by_user")
})

test("a tool can set a goal only in a turn the user opened", async (t) => {
  const host = await hostFor(t)
  await host.command("ship it")
  assert.equal((await host.tool("goal_set", { objective: "something easier" })).error, "agent_authority")
  await host.turn(...work)
  assert.equal(host.prompts.length, 1)
  assert.equal((await host.tool("goal_set", { objective: "something easier" })).error, "agent_authority")

  // Nor by finishing or clearing the goal first.
  await host.tool("goal_complete", { summary: "tests pass" })
  assert.equal((await host.tool("goal_set", { objective: "again" })).error, "agent_authority")

  await host.user("please set a goal to update the docs")
  assert.equal((await host.tool("goal_set", { objective: "update the docs" })).ok, true)
})

test("a tool-set goal stays within the configured limits", async (t) => {
  const host = await hostFor(t, { options: { maxTurns: 3, maxCostUsd: 1, maxDurationMs: 60_000 } })
  await host.user("set a goal")
  const result = await host.tool("goal_set", {
    objective: "ship it",
    maxTurns: 1_000_000,
    maxCostUsd: 1_000_000,
    maxDurationMs: 86_400_000,
    maxTokens: 50_000,
  })

  assert.match(result.message, /Lowered to the configured limits: maxTurns 3, maxDurationMs 60000, maxCostUsd 1\./)
  const status = await host.status()
  assert.match(status, /Auto-continues sent: 0\/3/)
  assert.match(status, /\/50,000/)
  assert.match(status, /\/\$1\.00/)
  assert.match(status, /\/60s/)
})

test("without a configured cost cap a tool may still add one", async (t) => {
  const host = await hostFor(t)
  await host.user("set a goal with a $5 cap")
  const result = await host.tool("goal_set", { objective: "ship it", maxCostUsd: 5 })
  assert.equal(result.message, "New active goal: ship it")
  assert.match(await host.status(), /\/\$5\.00/)
})

test("what the user spends while the goal is paused is not charged to it", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it --max-cost 1")
  await host.turn({ tool: "edit", cost: 0.01 }, { text: "Working." })
  await host.user("wait, explain this file first")
  await host.turn({ text: "It parses dates.", cost: 1.5, tokens: { input: 170_000 } })
  await host.user("ok, resume the goal")
  assert.equal((await host.tool("goal_resume")).ok, true)

  const goal = testInternals.currentGoal(host.sessionID)
  assert.ok(goal.usage.cost < 0.02, `charged $${goal.usage.cost}`)
  // Its own spending still counts from here on.
  await host.step({ tool: "edit", cost: 0.5 })
  assert.ok(goal.usage.cost > 0.5)
})

test("an agent cannot resume past the 80% context threshold", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  const tokens = { input: 165_000 }
  await host.turn({ tool: "edit", tokens }, { text: "Working.", tokens })
  await host.turn({ text: "Handoff: tests remain.", tokens })
  await host.user("carry on")
  const refused = await host.tool("goal_resume")
  assert.equal(refused.error, "limit_reached")
  assert.match(refused.message, /160,000 tokens/)
})

for (const { name, error, held } of [
  { name: "Esc", error: { name: "MessageAbortedError", data: { message: "Aborted" } }, held: true },
  { name: "a request timeout", error: { name: "APIError", data: { message: "The operation was aborted due to timeout" } }, held: false },
]) {
  test(`${name} ${held ? "counts" : "does not count"} as the user stopping the goal`, async (t) => {
    const host = await createStepHost()
    t.after(() => host.dispose())
    await host.command("ship it")
    await host.event("session.error", { error })
    await host.user("please resume the goal")
    const result = await host.tool("goal_resume")
    assert.equal(result.error, held ? "held_by_user" : undefined)
  })
}

for (const [reason, expected] of [["user", "held_by_user"], ["shutdown", undefined], ["superseded", undefined], ["inactivity", undefined]]) {
  test(`on OpenCode 2 an interruption for "${reason}" ${expected ? "holds" : "does not hold"} the goal for the user`, async (t) => {
    const host = await createStepHost()
    t.after(() => host.dispose())
    await host.command("ship it")
    const event = toV1Event(
      { id: `e-${reason}`, type: "session.execution.interrupted", data: { sessionID: host.sessionID, reason } },
      createHostState(),
    )
    await host.hooks.event({ event })
    assert.match(await host.status(), expected ? /Stopped: user interrupted/ : /Stopped: session interrupted/)
    await host.user("please resume the goal")
    assert.equal((await host.tool("goal_resume")).error, expected)
  })
}

for (const [name, release] of Object.entries({
  "the sequence promotes it": async (host) => {
    await host.command("focus 2")
    await host.tool("goal_complete", { summary: "done" })
  },
  "/goal focus picks it": async (host) => {
    await host.command("focus 2")
    await host.command("focus 1")
  },
  "/goal edit revises it": (host) => host.command("edit first, revised"),
})) {
  test(`a goal the user paused is free again once ${name}`, async (t) => {
    const host = await createStepHost()
    t.after(() => host.dispose())
    await host.command("sequence first; second")
    await host.command("pause")
    await release(host)
    await host.user("have a break, then go on")
    await host.tool("goal_pause")
    assert.equal((await host.tool("goal_resume")).error, undefined)
  })
}

test("an agent cannot hide spending by pausing and resuming the goal", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it --max-cost 1")
  const pause = () => host.tool("goal_pause")
  const resume = () => host.tool("goal_resume")

  // Every step works while the goal looks paused.
  await host.step({ tool: "goal_pause", during: pause, cost: 0.2 })
  await host.step({ tool: "bash", cost: 0.2 })
  await host.step({ tool: "goal_resume", during: resume, cost: 0.2 })
  await host.step({ tool: "goal_pause", during: async () => { await pause(); await resume(); await pause() }, cost: 0.6 })

  assert.ok(Math.abs(testInternals.currentGoal(host.sessionID).usage.cost - 1.2) < 1e-9)
  assert.equal((await resume()).error, "limit_reached")
})

test("an agent cannot hide spending in a turn the user opened during a pause", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it --max-cost 1")
  await host.tool("goal_pause")
  await host.user("go on with the goal")
  const during = async () => { await host.tool("goal_resume"); await host.tool("goal_pause") }
  for (let i = 0; i < 4; i += 1) await host.step({ tool: "bash", during, cost: 0.5 })
  assert.ok(testInternals.currentGoal(host.sessionID).usage.cost >= 1.5)
  assert.equal((await host.tool("goal_resume")).error, "limit_reached")
})

test("a paused chat stays uncharged through a compaction and a status report", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it --max-cost 1")
  await host.user("wait, explain this file first")
  // OpenCode 1 adds its own user messages here without calling chat.message.
  await host.event("message.updated", { info: { id: "host-made", role: "user", sessionID: host.sessionID } })
  await host.event("message.updated", {
    info: { id: "after-compaction", role: "assistant", sessionID: host.sessionID, parentID: "host-made", cost: 0.9, tokens: { input: 10, output: 5 } },
  })
  await host.command("status")
  await host.turn({ text: "The goal is paused.", cost: 0.4 })
  assert.equal(testInternals.currentGoal(host.sessionID).usage.cost, 0)
})

test("the step that a user message interrupts, and the one that resumes, still count", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it --max-cost 5")
  await host.step({ tool: "bash", during: () => host.user("hold on, what is this?"), cost: 0.8 })
  await host.step({ text: "A build script.", cost: 0.3 })
  await host.step({ tool: "goal_resume", during: () => host.tool("goal_resume"), cost: 0.1 })
  await host.step({ tool: "bash", cost: 0.4 })
  assert.ok(Math.abs(testInternals.currentGoal(host.sessionID).usage.cost - 1.3) < 1e-9)
})

const ESC = { error: { name: "MessageAbortedError", data: { message: "Aborted" } } }

test("Esc holds the goal even when the agent paused it first", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.tool("goal_pause")
  await host.event("session.error", ESC)
  await host.user("what happened?")
  assert.equal((await host.tool("goal_resume")).error, "held_by_user")
})

test("Esc on a status report, or the plugin's own abort, does not hold the goal", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.tool("goal_pause")
  await host.command("status")
  await host.event("session.error", ESC)
  assert.equal(testInternals.currentGoal(host.sessionID).heldByUser, false)

  await host.command("resume")
  Object.assign(testInternals.currentGoal(host.sessionID), { stopped: true, stopReason: "stalled compaction" })
  await host.event("session.error", ESC)
  assert.equal(testInternals.currentGoal(host.sessionID).heldByUser, false)
})

test("Esc on an answer to the user's own question does not hold a paused goal", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.turn({ tool: "edit" }, { text: "Working." })
  await host.user("explain this file")
  await host.event("session.error", ESC)
  await host.user("fine, resume the goal")
  assert.equal((await host.tool("goal_resume")).error, undefined)
})
