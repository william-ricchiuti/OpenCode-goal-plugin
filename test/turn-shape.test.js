import assert from "node:assert/strict"
import test from "node:test"
import { testInternals } from "../src/goal-plugin.js"
import { normalizeMessageList } from "../src/v2-bridge.js"
import { createStepHost } from "./support/step-host.js"

const { turnHasToolCall } = testInternals

const assistant = (...types) => ({ info: { role: "assistant" }, parts: types.map((type) => ({ type, text: "" })) })
const user = () => ({ info: { role: "user" }, parts: [{ type: "text", text: "go" }] })

test("a turn used a tool when any of its steps did, and earlier turns do not count", () => {
  assert.equal(turnHasToolCall([user(), assistant("tool"), assistant("text")]), true)
  assert.equal(turnHasToolCall([user(), assistant("text", "tool")]), true)
  assert.equal(turnHasToolCall([user(), assistant("tool"), user(), assistant("text")]), false)
  assert.equal(turnHasToolCall([assistant("tool"), assistant("text")]), true, "the user message may be outside the window")
  assert.equal(turnHasToolCall([user(), { info: { role: "assistant", summary: true }, parts: [{ type: "tool" }] }]), false)
  assert.equal(turnHasToolCall(null), false)
})

test("a goal whose turns end on a text-only step keeps running while it uses tools", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("refactor every module")
  for (let i = 0; i < 6; i += 1) {
    await host.turn({ tool: "edit" }, { tool: "bash" }, { text: `Module ${i} is done and its tests pass.` })
  }

  assert.equal(host.prompts.length, 6)
  assert.match(await host.status(), /State: active/)
})

test("short closing messages after tool steps are not scored as stalled", async (t) => {
  const host = await createStepHost({ options: { noToolCallTurnsBeforePause: 0 } })
  t.after(() => host.dispose())
  await host.command("refactor every module")
  for (let i = 0; i < 5; i += 1) {
    await host.turn({ tool: "edit" }, { text: "Continuing.", tokens: { output: 3 } })
  }

  assert.equal(host.prompts.length, 5)
  assert.match(await host.status(), /No-progress turns: 0/)
})

test("a goal that only talks still pauses after the grace window", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("refactor every module")
  await host.turn({ tool: "edit" }, { text: "The first module is done." })
  for (let i = 0; i < 4; i += 1) await host.turn({ text: `Thinking about module ${i} some more.` })

  assert.equal(host.prompts.length, 2)
  assert.match(await host.status(), /Stopped: no tool calls/)
})

test("OpenCode 2 transcripts are read per turn too", () => {
  const messages = normalizeMessageList(
    [
      { id: "u1", type: "user", text: "keep going" },
      { id: "a1", type: "assistant", content: [{ type: "tool", id: "c1", name: "shell" }] },
      { id: "a2", type: "assistant", content: [{ type: "text", text: "Tests pass; next module." }] },
    ],
    "session-1",
  )
  assert.equal(turnHasToolCall(messages), true)
})
