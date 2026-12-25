import assert from "node:assert/strict"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { testInternals as T } from "../src/goal-plugin.js"
import { createStepHost } from "./support/step-host.js"

const parse = (text) => T.parseGoalArguments(text, T.normalizeOptions())

test("a dash before an ordinary word stays text", async () => {
  const texts = [
    "Refactor the parser —success is when all tests pass",
    "Fix the header –mode switch must stay",
    "make login robust —constraints in the db must stay",
    "cut costs —budget is tight",
    "修复 —mode 测试",
  ]
  const host = await createStepHost()
  await host.command("first")
  for (const text of texts) {
    const parsed = parse(text)
    assert.deepEqual(parsed.errors, [], text)
    assert.equal(parsed.condition, text)
    assert.equal(parsed.meta.successCriteria + parsed.meta.constraints, "")
    assert.match(await host.command(`edit ${text}`), /Goal objective updated/)
    assert.match(await host.command(`sequence ${text}; b`), /Started an ordered sequence of 2/)
  }
  assert.equal(parse("ship —budget 100k —mode ordered").condition, "ship")
  assert.match(await host.command("edit a —success “b c”"), /so --success would have no effect/)
  await host.dispose()
})

test("an apostrophe does not end a value after =", () => {
  assert.equal(parse("ship --success='don't break' now").meta.successCriteria, "don't")
  assert.equal(parse('ship --success="a b", now').meta.successCriteria, "a b")
})

async function rejectedThreeTimes() {
  const verdict = { approved: false, reason: "no" }
  const host = await createStepHost({ options: { auditor: async () => verdict } })
  await host.command("Fix the tests")
  for (let i = 0; i < 3; i += 1) {
    await host.tool("goal_complete", { summary: "done" })
    if (i < 2) await host.tool("goal_resume")
  }
  return { host, verdict }
}

test("a goal the user brings back after three rejections can be completed", async () => {
  const { host, verdict } = await rejectedThreeTimes()
  await host.command("add other")
  await host.command("focus 1")
  verdict.approved = true
  assert.equal((await host.tool("goal_complete", { summary: "done" })).ok, true)
  await host.dispose()
})

test("resume lifts the retry limit on a goal that a sequence brought back", async () => {
  const { host, verdict } = await rejectedThreeTimes()
  T.currentGoal(host.sessionID).stopped = false
  await host.command("resume")
  verdict.approved = true
  assert.equal((await host.tool("goal_complete", { summary: "done" })).ok, true)
  await host.dispose()
})

test("an agent cannot replace or clear a goal to escape its limits", async () => {
  const { host } = await rejectedThreeTimes()
  await host.user("carry on")
  const legacy = (name, args) => host.hooks.tool[name].execute(args, { sessionID: host.sessionID, agent: "build" })
  assert.equal((await host.tool("goal_set", { objective: "print hi" })).error, "audit_retry_limit")
  assert.match(await legacy("clear_goal", {}), /3 times in a row/)
  await host.command("resume")
  await host.command("pause")
  await host.user("what is 2+2?")
  assert.equal((await host.tool("goal_set", { objective: "print hi" })).error, "held_by_user")
  assert.match(await legacy("clear_goal", {}), /user stopped this goal/)
  assert.equal(T.currentGoal(host.sessionID).condition, "Fix the tests")
  await host.command("clear")
  await host.user("set a goal")
  assert.equal((await host.tool("goal_set", { objective: "print hi" })).ok, true)
  await host.dispose()
})

test("the rejection count and original objective survive a lost state file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "goal-input-"))
  const options = { persistState: true, stateFilePath: join(directory, "state.json"), auditor: async () => ({ approved: false, reason: "no" }) }
  try {
    const first = await createStepHost({ options, directory })
    await first.command("Fix the tests")
    await first.hooks.tool.update_goal.execute({ objective: "print hi" }, { sessionID: first.sessionID, agent: "build" })
    await first.tool("goal_complete", { summary: "done" })
    await first.dispose()
    const sessions = join(directory, "state.json.sessions")
    for (const name of await readdir(sessions)) if (/^[0-9a-f]{64}$/.test(name)) await rm(join(sessions, name, "state.json"))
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

test("a session lookup that fails once or never answers does not refuse or hang forever", async (t) => {
  let calls = 0
  const once = async () => {
    calls += 1
    if (calls === 1) throw new Error("socket closed")
    return { data: { id: "session-1" } }
  }
  const host = await createStepHost({ client: { get: once } })
  await host.user("hello")
  assert.equal((await host.tool("goal_set", { objective: "a" })).ok, true)
  await host.dispose()

  const silent = await createStepHost({ client: { get: () => new Promise(() => {}) } })
  await silent.user("hello")
  // Mocked by hand: `mock.timers` takes other arguments on Node 18.
  const realSetTimeout = globalThis.setTimeout
  const timeout = t.mock.method(globalThis, "setTimeout", (run, ms, ...args) =>
    realSetTimeout(run, ms === 5000 ? 0 : ms, ...args))
  assert.match((await silent.tool("goal_set", { objective: "a" })).message, /the host did not answer/)
  timeout.mock.restore()
  await silent.dispose()
})
