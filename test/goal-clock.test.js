import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createStepHost } from "./support/step-host.js"

const HOUR = 3_600_000

function movableClock(t) {
  const realNow = Date.now.bind(Date)
  let offset = 0
  t.mock.method(Date, "now", () => realNow() + offset)
  return { advance: (ms) => (offset += ms) }
}

test("time spent paused is not charged to the goal", async (t) => {
  const clock = movableClock(t)
  const titles = []
  const host = await createStepHost({
    options: { sessionTitleStatus: true },
    client: { update: async (input) => titles.push(input.body?.title ?? input.title) },
  })
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.command("pause")
  clock.advance(HOUR)

  assert.match(await host.command("status"), /Elapsed: 0s\/900s/)
  await host.idle()
  assert.doesNotMatch(titles.at(-1), /1h/)

  await host.command("edit ship it with docs")
  await host.turn({ tool: "edit" }, { text: "Docs added." })
  assert.equal(host.prompts.length, 1)
  assert.match(await host.status(), /State: active/)
})

for (const [name, stop] of [
  ["a talk-only pause", async (host) => {
    for (let i = 0; i < 3; i += 1) await host.turn({ text: `Musing ${i}` })
  }],
  ["an agent pause", (host) => host.tool("goal_pause")],
  ["a blocker", (host) => host.turn({ text: "I need the API token.\n[goal:blocked]" })],
  ["a new human message", async (host) => {
    await host.turn({ tool: "edit" }, { text: "Step one." })
    await host.user("wait")
  }],
]) {
  test(`the clock stops at ${name}`, async (t) => {
    const clock = movableClock(t)
    const host = await createStepHost()
    t.after(() => host.dispose())
    await host.command("ship it")
    await stop(host)
    assert.match(await host.status(), /Stopped: /)
    clock.advance(HOUR)
    assert.match(await host.status(), /Elapsed: 0s\/900s/)
  })
}

test("/goal edit starts the clock again, so the time limit still applies", async (t) => {
  const clock = movableClock(t)
  const host = await createStepHost()
  t.after(() => host.dispose())
  await host.command("ship it")
  await host.command("pause")
  await host.command("edit ship it with docs")
  clock.advance(HOUR)
  assert.match(await host.status(), /Elapsed: 3600s\/900s/)
  await host.turn({ tool: "edit" }, { text: "Docs added." })
  assert.match(await host.status(), /Stopped: max duration reached/)
})

test("time while OpenCode was closed is not charged to a recovered goal", async (t) => {
  const clock = movableClock(t)
  const directory = await mkdtemp(join(tmpdir(), "goal-clock-"))
  t.after(() => rm(directory, { recursive: true, force: true }))

  const first = await createStepHost({ directory, options: { persistState: true } })
  await first.command("ship it")
  await first.dispose()
  clock.advance(HOUR)

  const second = await createStepHost({ directory, options: { persistState: true } })
  t.after(() => second.dispose())
  assert.match(await second.command("status"), /Elapsed: 0s\/900s[\s\S]*Stopped: recovered after restart/)
})
