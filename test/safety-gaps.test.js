// Promises the README makes that no other test held the code to. Each test here
// fails if the matching line in src/ is removed; scripts/mutation-contract.mjs
// checks that it does.
import assert from "node:assert/strict"
import test from "node:test"
import { promises as fs } from "node:fs"
import { randomUUID } from "node:crypto"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"
import { testInternals } from "../src/goal-plugin.js"
import { acquirePersistenceLease, persistenceLeaseInternals } from "../src/persistence-lease.js"
import { createStepHost } from "./support/step-host.js"

const SESSION = "session-1"
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const goalNow = () => testInternals.currentGoal(SESSION)

async function withDirectory(run) {
  const directory = await fs.mkdtemp(join(tmpdir(), "goal-safety-gaps-"))
  try {
    return await run(directory)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
}

const persisted = (directory) => ({ persistState: true, stateFilePath: join(directory, "state.json") })
const shardPath = (directory) =>
  testInternals.sessionPathsFor({ sessionDirectory: join(directory, "state.json.sessions") }, SESSION).stateFilePath
const savedGoal = async (directory) => JSON.parse(await fs.readFile(shardPath(directory), "utf8")).goals[0]

/* ---------------------------------- limits ---------------------------------- */

test("time a goal spends in the background does not count against its time limit", async () => {
  const host = await createStepHost()
  await host.command("first goal")
  const first = goalNow()
  await host.command("add second goal")
  first.pausedAt -= 600_000
  first.startedAt -= 600_000
  await host.command("focus 1")
  assert.equal(goalNow().condition, "first goal")
  assert.ok(Date.now() - goalNow().startedAt < 5_000)
  await host.dispose()
})

test("cost adds up across the messages of a goal", async () => {
  const host = await createStepHost({ options: { maxCostUsd: 5 } })
  await host.command("ship it")
  for (const [id, cost] of [["a", 2], ["b", 3], ["c", 1]]) {
    await host.event("message.updated", {
      info: { id, sessionID: SESSION, role: "assistant", cost, tokens: { output: 5 } },
    })
  }
  assert.equal(goalNow().usage.cost, 6)
  await host.dispose()
})

for (const { name, reached, field } of [
  { name: "a limit stop", reached: 100, field: "stopped" },
  { name: "the budget wrap-up", reached: 85, field: "budgetWrapupSent" },
]) {
  test(`${name} is on disk before its prompt is sent`, async () => withDirectory(async (directory) => {
    let atPrompt
    const host = await createStepHost({
      options: { ...persisted(directory), maxTokens: 100 },
      client: { promptAsync: async () => { atPrompt ??= await savedGoal(directory); return {} } },
    })
    await host.command("ship it")
    goalNow().totalTokens = reached
    const tokens = { input: 0, output: 60 }
    await host.turn({ tool: "bash", tokens }, { text: "Working.", tokens })
    assert.equal(atPrompt?.[field], true)
    await host.dispose()
  }))
}

/* ---------------------------- evidence and verdicts ---------------------------- */

for (const evidence of [undefined, "", "   "]) {
  test(`update_goal cannot complete a goal with ${JSON.stringify(evidence)} as evidence`, async () => {
    const host = await createStepHost()
    await host.command("ship it")
    await host.hooks.tool.update_goal.execute({ status: "complete", evidence }, { sessionID: SESSION, agent: "build" })
    assert.equal(goalNow()?.condition, "ship it")
    await host.dispose()
  })
}

for (const { name, auditor } of [
  { name: "throws", auditor: async () => { throw new Error("verifier crashed") } },
  { name: "answers with something other than true", auditor: async () => ({ approved: "no" }) },
]) {
  test(`a verifier that ${name} rejects a completion made with a tool`, async () => {
    const host = await createStepHost({ options: { auditor } })
    await host.command("ship it")
    await host.tool("goal_complete", { summary: "done", evidence: ["ran the tests"] })
    assert.equal(goalNow()?.stopReason, "audit rejected")
    await host.dispose()
  })

  test(`a verifier that ${name} rejects a completion made with the marker`, async () => {
    const host = await createStepHost({ options: { auditor } })
    await host.command("ship it")
    await host.turn({ tool: "bash" }, { text: "[goal:evidence] ran the tests\n[goal:complete]" })
    assert.equal(goalNow()?.stopReason, "audit rejected")
    await host.dispose()
  })
}

test("a verdict with two answers is a rejection, whichever comes last", () => {
  for (const text of ["[audit:rejected]\nno\n[audit:approved]", "[audit:approved]\n[audit:rejected]"]) {
    assert.equal(testInternals.parseAuditVerdict(text).approved, false)
  }
})

/* ------------------------------ session ownership ------------------------------ */

async function plantClaim(stateFilePath, owner) {
  const lease = await acquirePersistenceLease(stateFilePath)
  await lease.release()
  const token = randomUUID()
  await fs.writeFile(
    join(lease.claimDirectoryPath, persistenceLeaseInternals.claimNameFor(token)),
    JSON.stringify({ ...lease.owner, token, ...owner }),
  )
}

test("a claim from another computer blocks, since its process cannot be checked", async () => withDirectory(async (directory) => {
  const state = join(directory, "state.json")
  await plantClaim(state, { hostname: `not-${hostname()}`, pid: 2_147_483_647 })
  await assert.rejects(acquirePersistenceLease(state), { reason: "owned_elsewhere" })
}))

test("an owner that may not be signalled counts as alive", async (t) => withDirectory(async (directory) => {
  const state = join(directory, "state.json")
  await plantClaim(state, { pid: process.pid + 1 })
  t.mock.method(process, "kill", () => { throw Object.assign(new Error("not permitted"), { code: "EPERM" }) })
  await assert.rejects(acquirePersistenceLease(state), { reason: "owned_elsewhere" })
}))

test("dispose keeps the session's claim until a queued save has finished", async (t) => withDirectory(async (directory) => {
  const host = await createStepHost({ options: persisted(directory) })
  await host.command("first goal")
  const claims = `${shardPath(directory)}.lock.claims-v2`
  const writeFile = fs.writeFile
  let finishWrite
  t.mock.method(fs, "writeFile", async (path, ...rest) => {
    if (/state\.json\.[^/\\]*\.tmp$/.test(String(path)) && !finishWrite) {
      await new Promise((resolve) => { finishWrite = resolve })
    }
    return writeFile.call(fs, path, ...rest)
  })
  const command = host.command("second goal")
  while (!finishWrite) await wait(2)
  const disposal = host.dispose()
  await wait(40)
  assert.equal((await fs.readdir(claims)).length, 1)
  finishWrite()
  await Promise.all([command, disposal])
  assert.deepEqual(await fs.readdir(claims), [])
}))

/* -------------------------------- continuing -------------------------------- */

test("a turn that arrives during the delay between continuations is read, not talked over", async () => {
  const host = await createStepHost({ options: { minDelayMs: 1_000 } })
  await host.command("ship it")
  await host.turn({ tool: "bash" }, { text: "First part done." })
  assert.equal(host.prompts.length, 1)
  await host.step({ tool: "bash" })
  await host.step({ text: "Second part done." })
  const idle = host.idle()
  await wait(50)
  host.step({ text: "[goal:evidence] ran the tests\n[goal:complete]" })
  await idle
  assert.equal(host.prompts.length, 1)
  await host.dispose()
})

test("no continuation is sent when its claim cannot be saved", async (t) => withDirectory(async (directory) => {
  const host = await createStepHost({ options: persisted(directory) })
  await host.command("ship it")
  const rename = fs.rename
  t.mock.method(fs, "rename", async (from, to) => {
    if (String(to).endsWith("state.json")) throw Object.assign(new Error("disk full"), { code: "ENOSPC" })
    return rename.call(fs, from, to)
  })
  await host.turn({ tool: "bash" }, { text: "Working." })
  assert.equal(host.prompts.length, 0)
  assert.equal(goalNow().stopReason, "continuation claim persistence failed")
  t.mock.restoreAll()
  await host.dispose()
}))

test("a turn spent thinking is not a stalled turn", async () => {
  const host = await createStepHost({ options: { noToolCallTurnsBeforePause: 0 } })
  await host.command("ship it")
  for (let turn = 0; turn < 5; turn += 1) {
    await host.turn({ text: "", tokens: { output: 0, reasoning: 5_000 } })
  }
  assert.equal(goalNow().stopped, false)
  await host.dispose()
})
