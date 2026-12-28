import assert from "node:assert/strict"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const state = async (host) => (await host.status()).match(/State: ([^\n]*)/)?.[1] ?? "none"

test("a turn whose continuation waits for a child counts once against the stall limits", async () => {
  let busyChild = false
  const host = await createStepHost({
    options: { noToolCallTurnsBeforePause: 2, noContinueWhileChildrenActive: true },
    client: {
      children: async () => ({ data: [{ id: "child-1" }] }),
      status: async () => ({ data: { "child-1": { type: busyChild ? "busy" : "idle" } } }),
    },
  })
  await host.command("refactor")
  busyChild = false
  await host.hostTurn({ tool: "edit" }, { text: "one done" })
  assert.equal(host.prompts.length, 1)
  busyChild = true
  await host.hostTurn({ text: "waiting for the child to finish its part of the work" })
  assert.equal(host.prompts.length, 1)
  assert.match(await state(host), /active|running/i)
  await host.dispose()
})

test("a refused prompt after a promotion does not complete the next goal with the old report", async () => {
  let refusals = 0
  let host
  const sent = []
  host = await createStepHost({
    client: {
      promptAsync: async (input) => {
        if (refusals-- > 0) return { error: { name: "UnknownError" } }
        const parts = input.body?.parts || input.parts
        sent.push(parts[0].text)
        const entry = host.hostMessage("user", parts)
        await host.hooks["chat.message"](
          { sessionID: host.sessionID, messageID: entry.info.id, agent: "build" },
          { message: entry.info, parts: entry.parts },
        )
        return {}
      },
    },
  })
  await host.command("sequence alpha task; beta task; gamma task")
  refusals = 1
  await host.hostTurn({ tool: "edit" }, { text: "Done.\n[goal:evidence] alpha tests pass\n[goal:complete]" })
  await wait(150)
  assert.equal(sent.length, 1)
  assert.match(await host.status(), /goal: beta task/)
  await host.dispose()
})

test("a transcript read that fails for both idle events of a turn counts as one failure", async () => {
  let failures = 0
  let host
  host = await createStepHost({
    options: { maxPromptFailures: 2 },
    client: {
      messages: async () => {
        if (failures-- > 0) throw new Error("socket hang up")
        return { data: structuredClone(host?.transcript ?? []) }
      },
    },
  })
  await host.command("refactor")
  await host.step({ tool: "edit" })
  await host.step({ text: "one done" })
  failures = 2
  await host.hostIdle(150)
  assert.match(await state(host), /active|running/i)
  assert.equal(host.prompts.length, 1)
  await host.dispose()
})

for (const [name, change] of [
  ["changes the objective", (tool) => tool("update_goal", { objective: "refactor the parser only" })],
  ["pauses and resumes the goal", async (tool) => {
    await tool("goal_pause", { reason: "checking" })
    await tool("goal_resume", {})
  }],
]) {
  test(`a goal keeps its driver when the agent ${name} while a retry is waiting`, async () => {
    let failures = 0
    let host
    host = await createStepHost({
      options: { minDelayMs: 100, maxPromptFailures: 9 },
      client: {
        messages: async () => {
          if (failures-- > 0) throw new Error("socket hang up")
          return { data: structuredClone(host?.transcript ?? []) }
        },
      },
    })
    const tool = (id, args) => host.hooks.tool[id].execute(args, { sessionID: host.sessionID, agent: "build" })
    await host.command("refactor")
    await host.step({ text: "one done" })
    failures = 2
    await host.hostIdle(10)
    // The retry waits 200 ms. A command turn starts and ends before that.
    await host.command("status")
    host.busy()
    await host.step({ tool: "goal", during: () => change(tool) })
    await host.step({ text: "changed" })
    failures = 2
    await host.hostIdle(1000)
    assert.match(await state(host), /active|running/i)
    assert.equal(host.prompts.length, 1)
    await host.dispose()
  })
}
