import assert from "node:assert/strict"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check, ms = 1500) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(5)) if (await check()) return true
  return false
}
const state = async (host) => (await host.status()).match(/State: ([^\n]*)/)?.[1] ?? "none"
const work = { tool: "edit" }

// A promptAsync that hands over to `run` and then admits the message itself.
function gatedPrompt() {
  const gate = { calls: 0, before: null }
  gate.promptAsync = async (input) => {
    gate.calls += 1
    await gate.before?.()
    const host = gate.host
    const parts = input.body?.parts || input.parts
    host.prompts.push(parts.map((part) => part.text).join("\n"))
    const entry = host.hostMessage("user", parts)
    await host.hooks["chat.message"](
      { sessionID: host.sessionID, messageID: entry.info.id, agent: "build" },
      { message: entry.info, parts: entry.parts },
    )
    return {}
  }
  return gate
}

test("a continuation overtaken by a new goal is not taken for a human message", async () => {
  const gate = gatedPrompt()
  const host = (gate.host = await createStepHost({ client: { promptAsync: gate.promptAsync } }))
  await host.command("first task")
  gate.before = async () => {
    gate.before = null
    const output = { parts: [{ type: "text", text: "replace second task" }] }
    await host.hooks["command.execute.before"](
      { command: "goal", sessionID: host.sessionID, arguments: "replace second task" },
      output,
    )
    gate.commandParts = output.parts
  }
  await host.turn(work, { text: "one done" })
  assert.equal(gate.calls, 1)
  assert.match(await state(host), /active|running/i)

  // The command's own turn is still recognized after that continuation.
  const entry = host.hostMessage("user", gate.commandParts)
  await host.hooks["chat.message"](
    { sessionID: host.sessionID, messageID: entry.info.id, agent: "build" },
    { message: entry.info, parts: entry.parts },
  )
  assert.match(await state(host), /active|running/i)
  await host.dispose()
})

for (const [label, refuse] of [
  ["throws", async () => { throw new Error("socket hang up") }],
  ["returns an error", async () => ({ error: { name: "UnknownError" } })],
]) {
  test(`a continuation prompt that ${label} once is sent again without another idle`, async () => {
    const gate = gatedPrompt()
    let failures = 1
    const host = (gate.host = await createStepHost({
      client: { promptAsync: (input) => (failures-- > 0 ? refuse() : gate.promptAsync(input)) },
    }))
    await host.command("refactor")
    await host.hostTurn(work, { text: "one done" })
    assert.ok(await until(() => host.prompts.length === 1))
    await wait(40)
    assert.equal(host.prompts.length, 1)
    assert.match(await state(host), /active|running/i)
    await host.dispose()
  })
}

test("prompt failures are retried only up to maxPromptFailures, then the goal pauses", async () => {
  let calls = 0
  const host = await createStepHost({
    options: { maxPromptFailures: 3 },
    client: { promptAsync: async () => { calls += 1; throw new Error("down") } },
  })
  await host.command("refactor")
  await host.hostTurn(work, { text: "one done" })
  assert.ok(await until(async () => /paused/i.test(await state(host))))
  await wait(60)
  assert.equal(calls, 3)
  await host.dispose()
})

for (const [label, stop] of [
  ["pausing", (host) => host.command("pause")],
  ["clearing", (host) => host.command("clear")],
  ["disposing", (host) => host.dispose()],
  ["replacing", (host) => host.command("replace other task")],
]) {
  test(`${label} cancels a scheduled continuation retry`, async () => {
    let calls = 0
    const host = await createStepHost({
      options: { minDelayMs: 40 },
      client: { promptAsync: async () => { calls += 1; throw new Error("down") } },
    })
    await host.command("refactor")
    await host.hostTurn(work, { text: "one done" })
    assert.equal(calls, 1)
    await stop(host)
    await wait(150)
    assert.equal(calls, 1)
    await host.dispose()
  })
}

test("a transcript read that fails after the command turn is retried, not thrown", async () => {
  let failures = 1
  let host
  host = await createStepHost({
    client: {
      messages: async () => {
        if (host && failures-- > 0) throw new Error("socket hang up")
        return { data: structuredClone(host?.transcript ?? []) }
      },
    },
  })
  await host.command("refactor")
  failures = 1
  await host.step(work)
  await host.step({ text: "one done" })
  await host.idle()
  assert.ok(await until(() => host.prompts.length === 1))
  await host.dispose()
})

test("a step finished before the goal existed is not billed when its event repeats", async () => {
  const host = await createStepHost()
  await host.user("hello")
  const early = await host.step({ text: "hi", tokens: { input: 50_000 } })
  await host.command("refactor")
  await host.event("message.updated", { info: structuredClone(early.info) })
  const goalStatus = await host.status()
  assert.doesNotMatch(goalStatus, /50[,.]?[01]/)
  await host.dispose()
})

test("a compaction OpenCode 1 writes into the transcript is not a human message", async () => {
  const host = await createStepHost()
  await host.command("refactor")
  await host.hostTurn(work, { text: "one done" })
  assert.equal(host.prompts.length, 1)
  host.busy()
  await host.step(work)
  host.compact()
  await host.hostIdle()
  assert.match(await state(host), /active|running/i)
  assert.equal(host.prompts.length, 2)
  await host.dispose()
})

test("a title or compaction call does not change the model the goal continues with", async () => {
  const seen = []
  const gate = gatedPrompt()
  const host = (gate.host = await createStepHost({
    client: { promptAsync: (input) => (seen.push(input.body || input), gate.promptAsync(input)) },
  }))
  const params = (agent, modelID) =>
    host.hooks["chat.params"](
      {
        sessionID: host.sessionID,
        agent,
        model: { providerID: "p", id: modelID, modelID },
        message: { agent: "build" },
      },
      {},
    )
  // The title is written while the first turn runs, in which the agent sets a goal.
  await host.user("refactor everything")
  await params("build", "big")
  await params("title", "small")
  await host.tool("goal_set", { objective: "refactor" })
  await host.hostTurn(work, { text: "one done" })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].agent, "build")
  assert.equal(seen[0].model.modelID, "big")
  await host.dispose()
})

test("Esc while OpenCode waits to retry a provider pauses the goal for the user", async () => {
  const host = await createStepHost()
  await host.command("refactor")
  host.busy()
  await host.step(work)
  host.publish("session.status", { status: { type: "retry", attempt: 1, message: "overloaded", next: 1 } })
  await host.hostIdle()
  assert.match(await host.status(), /user interrupted|user interruption/i)
  assert.equal(host.prompts.length, 0)
  await host.dispose()
})

test("a provider retry that succeeds does not pause the goal", async () => {
  const host = await createStepHost()
  await host.command("refactor")
  host.publish("session.status", { status: { type: "retry", attempt: 1, message: "overloaded", next: 1 } })
  await host.hostTurn(work, { text: "one done" })
  assert.equal(host.prompts.length, 1)
  await host.dispose()
})

test("dismissing the agent's question pauses the goal", async () => {
  const host = await createStepHost()
  await host.command("refactor")
  host.busy()
  await host.step({ tool: "question" })
  host.publish("question.rejected", { requestID: "question-1" })
  await host.hostIdle()
  assert.match(await host.status(), /question/i)
  assert.match(await state(host), /paused/i)
  assert.equal(host.prompts.length, 0)
  await host.dispose()
})

const overflow = { name: "ContextOverflowError", data: { message: "prompt is too long" } }

for (const turn of ["command", "continuation"]) {
  test(`a context overflow OpenCode recovers from in a ${turn} turn keeps the goal running`, async () => {
    const host = await createStepHost()
    await host.command("refactor")
    if (turn === "continuation") await host.hostTurn(work, { text: "one done" })
    const before = host.prompts.length
    const prompt = host.lastUser()
    host.busy()
    host.publish("session.error", { error: overflow })
    host.compact({ replay: prompt })
    await host.step(work)
    await host.step({ text: "two done" })
    await host.hostIdle()
    assert.match(await state(host), /active|running/i)
    assert.equal(host.prompts.length, before + 1)
    await host.dispose()
  })
}

test("a context overflow OpenCode cannot recover from still pauses the goal", async () => {
  const host = await createStepHost()
  await host.command("refactor")
  host.busy()
  host.publish("session.error", { error: overflow })
  host.hostMessage("assistant", [], { parentID: host.lastUser().info.id, error: overflow })
  await host.hostIdle()
  assert.match(await state(host), /paused/i)
  await host.dispose()
})

test("a context overflow followed by idle with compaction off pauses the goal", async () => {
  const host = await createStepHost()
  await host.command("refactor")
  host.busy()
  host.publish("session.error", { error: overflow })
  await host.hostIdle()
  assert.match(await state(host), /paused/i)
  assert.equal(host.prompts.length, 0)
  await host.dispose()
})

for (const ending of ["hostTurn", "turn"]) {
  test(`an ordered sequence starts its next goal once, without another idle (${ending})`, async () => {
    const host = await createStepHost()
    await host.command("sequence alpha; beta")
    await host[ending](work, { text: "done\n[goal:evidence] alpha verified\n[goal:complete]" })
    assert.equal(host.prompts.length, 1)
    assert.match((await host.systemPrompt()).join("\n"), /beta/)
    await host.dispose()
  })
}

test("an idle that arrives during the cooldown still gets its continuation, once", async () => {
  const host = await createStepHost({ options: { minDelayMs: 80 } })
  await host.command("refactor")
  await host.hostTurn(work, { text: "one done" })
  assert.equal(host.prompts.length, 1)
  // This turn ends inside the cooldown, then a quick subtask turn follows.
  host.publish("session.status", { status: { type: "idle" } })
  await host.step(work)
  await host.step({ text: "two done" })
  await host.hostIdle(10)
  assert.ok(await until(() => host.prompts.length === 2))
  await wait(200)
  assert.equal(host.prompts.length, 2)
  await host.dispose()
})

test("a goal set in Plan mode continues with Build once it is resumed there", async () => {
  const agents = []
  const gate = gatedPrompt()
  const host = (gate.host = await createStepHost({
    client: { promptAsync: (input) => (agents.push((input.body || input).agent), gate.promptAsync(input)) },
  }))
  host.setAgent("plan")
  await host.command("refactor")
  await host.hostTurn({ text: "noted" })
  host.setAgent("build")
  await host.user("looks good")
  await host.hostTurn({ text: "ok" })
  await host.command("resume")
  await host.hostTurn(work, { text: "one done" })
  assert.deepEqual(agents, ["build"])
  await host.dispose()
})
