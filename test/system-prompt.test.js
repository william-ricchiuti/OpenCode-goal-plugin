import assert from "node:assert/strict"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

test("the goal reaches the system array that OpenCode 1 keeps", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")

  const merged = await host.systemPrompt(["You are a coding agent.", "Project rules."])
  assert.equal(merged.length, 2)
  assert.match(merged[0], /^You are a coding agent\.[\s\S]*<goal_objective>\nship it\n<\/goal_objective>/)
  assert.equal(merged[1], "Project rules.")

  const empty = await host.systemPrompt([])
  assert.equal(empty.length, 1)
  assert.match(empty[0], /<goal_objective>\nship it/)
})

test("a paused goal's hold notice reaches the same array", async (t) => {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.command("pause")
  await host.user("what does this file do?")

  assert.match((await host.systemPrompt())[0], /<goal_state>paused<\/goal_state>/)
})

// OpenCode 1 runs the same hook for these calls and does not say which agent it is.
for (const prompt of [
  "You are a title generator. You output ONLY a thread title. Nothing else.",
  "You are an anchored context summarization assistant for coding sessions.",
  "You are a context summarization agent. You are given a conversation between a user and an agent.",
]) {
  test(`the goal stays out of the prompt that begins "${prompt.slice(0, 40)}"`, async (t) => {
    const host = await createStepHost()
    t.after(() => host.dispose())
    await host.command("ship it")
    assert.deepEqual(await host.systemPrompt([prompt]), [prompt])
  })
}
