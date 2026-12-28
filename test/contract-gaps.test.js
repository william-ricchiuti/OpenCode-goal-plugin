import assert from "node:assert/strict"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test("a completionAudit value that is not a boolean leaves the verifier on", async (t) => {
  const host = await createStepHost({ options: { completionAudit: "yes" } })
  t.after(() => host.dispose())
  await host.command("ship it")
  const status = await host.status()
  assert.match(status, /Completion audit:/)
  assert.doesNotMatch(status, /independent verifier off/)
})

test("a scheduled retry sends nothing into a turn that has started meanwhile", async (t) => {
  let calls = 0
  const host = await createStepHost({
    options: { minDelayMs: 100 },
    client: { promptAsync: async () => { calls += 1; throw new Error("down") } },
  })
  t.after(() => host.dispose())
  await host.command("refactor")
  host.busy()
  await host.step({ tool: "edit" })
  await host.step({ text: "one done" })
  await host.hostIdle(10)
  for (let tries = 0; calls === 0 && tries < 100; tries += 1) await wait(5)
  assert.equal(calls, 1)
  // The retry is due 200 ms after the failure.
  host.busy()
  await wait(400)
  assert.equal(calls, 1)
})
