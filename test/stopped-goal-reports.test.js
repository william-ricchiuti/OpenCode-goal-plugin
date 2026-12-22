import assert from "node:assert/strict"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

async function hostFor(t, options) {
  const host = await createStepHost({ options })
  t.after(() => host.dispose())
  return host
}

const working = [{ tool: "edit" }, { text: "Almost there." }]
const DONE = "[goal:evidence] npm test: 12 passing\n[goal:complete]"

// Drive a goal into its final handoff turn, by turns or by context size.
const limits = {
  "turn limit": async (host) => {
    await host.command("ship it --max-turns 1")
    await host.turn(...working)
    await host.turn(...working)
  },
  "context threshold": async (host) => {
    await host.command("ship it")
    await host.turn({ tool: "edit", tokens: { input: 165_000 } }, { text: "Almost there.", tokens: { input: 165_000 } })
  },
}

for (const [name, reachLimit] of Object.entries(limits)) {
  test(`${name}: a completion reported in the handoff turn is recorded`, async (t) => {
    const byMarker = await hostFor(t)
    await reachLimit(byMarker)
    assert.match(byMarker.prompts.at(-1), /<budget_wrapup>/)
    assert.match((await byMarker.systemPrompt())[0], /<goal_state>final-handoff<\/goal_state>/)
    await byMarker.idle() // a repeated idle for the turn before must not use the handoff up
    await byMarker.turn({ tool: "bash" }, { text: DONE })
    assert.match(await byMarker.status(), /State: achieved/)

    const byTool = await hostFor(t)
    await reachLimit(byTool)
    assert.equal((await byTool.tool("goal_complete", { summary: "12 tests pass" })).ok, true)
    assert.match(await byTool.status(), /State: achieved/)
  })

  test(`${name}: a handoff without a completion stays paused and sends nothing more`, async (t) => {
    const host = await hostFor(t)
    await reachLimit(host)
    const sent = host.prompts.length
    await host.turn({ text: "Done: the parser. Remaining: the docs." })
    await host.turn({ text: DONE })

    assert.equal(host.prompts.length, sent)
    assert.match(await host.status(), /State: paused/)
    assert.match((await host.systemPrompt())[0], /<goal_state>paused<\/goal_state>/)
  })
}

test("a blocker reported in the handoff turn is recorded", async (t) => {
  const host = await hostFor(t)
  await limits["turn limit"](host)
  await host.turn({ text: "I need the staging password.\n[goal:blocked]" })
  assert.match(await host.status(), /State: blocked[\s\S]*Blocked reason: I need the staging password\./)
})

test("the verifier still decides a completion reported in the handoff turn", async (t) => {
  const host = await hostFor(t, { auditor: async () => ({ approved: false, reason: "docs missing" }) })
  await limits["turn limit"](host)
  await host.turn({ text: DONE })
  assert.match(await host.status(), /State: paused[\s\S]*Stopped: audit rejected/)
  assert.equal((await host.tool("goal_resume")).error, "limit_reached")
})

test("a human message ends the handoff turn", async (t) => {
  const host = await hostFor(t)
  await limits["turn limit"](host)
  await host.user("never mind, explain the parser")
  assert.equal((await host.tool("goal_complete", { summary: "x" })).ok, false)
  await host.turn({ text: DONE })
  assert.match(await host.status(), /State: paused/)
  assert.equal((await host.tool("goal_complete", { summary: "x" })).ok, false)
})

for (const auditMessages of [true, false]) {
  test(`a paused goal cannot be completed or blocked by tool (auditMessages: ${auditMessages})`, async (t) => {
    const host = await hostFor(t, { auditMessages })
    await host.command("ship it")
    await host.command("pause")
    await host.user("hello")

    const complete = await host.tool("goal_complete", { summary: "all done" })
    assert.equal(complete.ok, false)
    assert.match(complete.message, /Cannot complete this goal: it is paused \(paused\)/)
    assert.equal((await host.tool("goal_block", { blocker: "need input" })).ok, false)
    assert.match(await host.status(), /State: paused[\s\S]*Stopped: paused/)
  })
}

test("a Plan-held goal cannot be completed by tool", async (t) => {
  const host = await hostFor(t, { auditMessages: false })
  host.setAgent("plan")
  await host.command("ship it")
  await host.user("what is the plan?")
  assert.equal((await host.tool("goal_complete", { summary: "all done" })).ok, false)
  assert.match(await host.status(), /Stopped: plan agent active/)
})

test("/goal pause ends the handoff turn", async (t) => {
  const host = await hostFor(t)
  await limits["turn limit"](host)
  await host.hooks["command.execute.before"]({ command: "goal", sessionID: host.sessionID, arguments: "pause" }, { parts: [] })
  assert.equal((await host.tool("goal_complete", { summary: "x" })).ok, false)
})

test("/goal resume works while the verifier is still judging a handoff report", async (t) => {
  let judge
  const host = await hostFor(t, { auditor: () => new Promise((resolve) => { judge = resolve }) })
  await limits["turn limit"](host)
  await host.step({ text: DONE })
  const idle = host.idle()
  while (!judge) await new Promise((resolve) => setTimeout(resolve, 1))

  assert.match(await host.command("resume"), /Goal resumed with fresh limits/)
  judge({ approved: false, reason: "docs missing" })
  await idle
  assert.match(await host.status(), /State: active/)

  // The old verdict must not have left the resumed goal without a driver.
  const sent = host.prompts.length
  await host.turn(...working)
  assert.equal(host.prompts.length, sent + 1)
})

test("Esc ends the handoff turn", async (t) => {
  const host = await hostFor(t)
  await limits["turn limit"](host)
  await host.event("session.error", { error: { name: "MessageAbortedError", data: { message: "Aborted" } } })
  assert.equal((await host.tool("goal_complete", { summary: "x" })).ok, false)
})

for (const [name, args, setup] of [
  ["edit", "edit ship it with docs", async () => {}],
  ["add", "add write the docs", async () => {}],
  ["focus", "focus 2", async (host) => { await host.command("add another goal"); await host.command("focus 1") }],
]) {
  test(`/goal ${name} while a completion is being judged leaves the goal running`, async (t) => {
    let judge
    const host = await hostFor(t, { auditor: () => new Promise((resolve) => { judge = resolve }) })
    await host.command("ship it")
    await setup(host)
    await host.step({ text: DONE })
    const idle = host.idle()
    while (!judge) await new Promise((resolve) => setTimeout(resolve, 1))
    await host.command(args)
    const sent = host.prompts.length
    await host.turn(...working)
    assert.equal(host.prompts.length, sent + 1)
    judge({ approved: true })
    await idle
    assert.match(await host.status(), /State: active/)
  })
}

test("a verdict from before a goal went to the background no longer counts", async (t) => {
  let judge
  const host = await hostFor(t, { auditor: () => new Promise((resolve) => { judge = resolve }) })
  await host.command("ship it")
  await host.command("add another goal")
  await host.command("focus 1")
  await host.step({ text: DONE })
  const idle = host.idle()
  while (!judge) await new Promise((resolve) => setTimeout(resolve, 1))
  await host.command("focus 2")
  await host.command("focus 1")
  judge({ approved: true })
  await idle
  assert.doesNotMatch(await host.status(), /State: achieved/)
})

test("/goal edit while a continuation is being sent does not pause the goal", async (t) => {
  const host = await createStepHost({
    client: {
      promptAsync: async (input) => {
        const parts = input.body?.parts || input.parts
        const output = { parts: [] }
        await host.hooks["command.execute.before"]({ command: "goal", sessionID: host.sessionID, arguments: "edit ship it with docs" }, output)
        await host.hooks["chat.message"](
          { sessionID: host.sessionID, messageID: "continuation-1", agent: "build" },
          { message: { id: "continuation-1", role: "user", sessionID: host.sessionID }, parts },
        )
        return {}
      },
    },
  })
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.turn(...working)
  assert.match(await host.status(), /State: active/)
})
