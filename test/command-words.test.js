import assert from "node:assert/strict"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

async function withGoal(t) {
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  return host
}

test("control words work in any case and with a filler word", async (t) => {
  const host = await withGoal(t)
  for (const [input, expected] of [
    ["Pause", /Goal paused: ship it/],
    ["pause now", /already paused/],
    ["pause for now", /already paused/],
    ["Pause the current goal", /already paused/],
    ["pause, please", /already paused/],
    ["STATUS", /Active goal: ship it/],
    ["status?", /Active goal: ship it/],
    ["History", /Goal history for: ship it/],
    ["List", /Goals \(1\)/],
    ["Resume please", /Goal resumed with fresh limits: ship it/],
  ]) {
    assert.match(await host.command(input), expected, input)
    assert.match(await host.status(), /Active goal: ship it/, `${input} must keep the goal`)
  }
  assert.match(await host.command("Stop the goal"), /Goal cleared/)
  assert.match(await host.status(), /No active goal/)
})

test("objectives that begin with a control word stay objectives", async (t) => {
  const host = await withGoal(t)
  for (const objective of ["stop the memory leak", "clear the cache on logout", "Resume parsing after a syntax error", "statusbar fixes"]) {
    await host.command(objective)
    assert.ok((await host.status()).startsWith(`Active goal: ${objective}\n`), objective)
  }
})

test("sequence and edit refuse goal flags instead of storing them", async (t) => {
  const host = await withGoal(t)
  assert.match(await host.command("sequence build it; test it --max-cost 2"), /does not take flags, so --max-cost would have no effect/)
  assert.match(await host.command("edit ship it all --max-turns=20"), /changes only the objective, so --max-turns/)
  assert.match(await host.status(), /Active goal: ship it\n/)

  await host.command('edit "document the --max-turns flag"')
  assert.match(await host.status(), /Active goal: document the --max-turns flag\n/)
  await host.command("sequence run pytest --verbose; ship it")
  assert.match(await host.status(), /Active goal: run pytest --verbose\n/)
})

test("the flag error lists every documented limit flag", async (t) => {
  const host = await withGoal(t)
  assert.match(await host.command("x --max-cost -1"), /Supported flags:.*--max-cost/)
})
