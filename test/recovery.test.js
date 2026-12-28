import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { acquirePersistenceLease } from "../src/persistence-lease.js"
import { createStepHost } from "./support/step-host.js"

const SESSION = "session-1"

const shardFor = (stateFilePath, sessionID = SESSION) =>
  join(`${stateFilePath}.sessions`, createHash("sha256").update(sessionID).digest("hex"), "state.json")

const logText = (host) => JSON.stringify(host.logs)

async function workspace(t) {
  const directory = await fs.mkdtemp(join(tmpdir(), "goal-recovery-"))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const stateFilePath = join(directory, "goals", "state.json")
  const open = async (options = {}, sessionID = SESSION) => {
    const host = await createStepHost({
      directory,
      sessionID,
      options: { persistState: true, stateFilePath, lifecycleMessages: false, ...options },
    })
    t.after(() => host.dispose())
    return host
  }
  return { directory, stateFilePath, shard: shardFor(stateFilePath), open }
}

const readJSON = async (path) => JSON.parse(await fs.readFile(path, "utf8"))
const copies = async (shard) => (await fs.readdir(dirname(shard))).filter((name) => name.includes(".corrupt."))
const failWith = (code) => {
  throw Object.assign(new Error(`${code}: injected`), { code })
}

test("a sequence whose current goal finished just before a restart comes back paused", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("sequence first job; second job")
  await first.dispose()
  const saved = await readJSON(shard)
  const ledger = `${shard}.ledger.jsonl`
  const event = (await fs.readFile(ledger, "utf8")).trim().split("\n").map((line) => JSON.parse(line))
    .find((entry) => entry.goalId === saved.goals[0].goalId)
  await fs.appendFile(ledger, `${JSON.stringify({ ...event, ts: Date.now(), type: "completed", detail: "done" })}\n`)

  const host = await open()
  await host.user("hello")
  await host.turn({ tool: "read", text: "Hello." })
  assert.equal(host.prompts.length, 0, "no unattended work starts by itself")
  const { goals } = await readJSON(shard)
  assert.equal(goals.length, 1)
  assert.equal(goals[0].condition, "second job")
  assert.equal(goals[0].stopped, true)
  assert.equal(goals[0].stopReason, "recovered after restart")
  assert.ok(goals[0].pausedAt > 0, "its clock is paused")
  await host.command("resume")
  assert.match(await host.status(), /second job/)
  assert.equal((await readJSON(shard)).goals[0].stopped, false)
})

for (const code of ["EACCES", "EIO", "EMFILE"]) {
  test(`${code} on the state file leaves the file alone and makes goals unavailable`, async (t) => {
    const { shard, open } = await workspace(t)
    const first = await open()
    await first.command("finish the report")
    await first.dispose()
    const before = await fs.readFile(shard, "utf8")

    const readFile = fs.readFile
    const mock = t.mock.method(fs, "readFile", async (path, ...rest) =>
      path === shard ? failWith(code) : readFile.call(fs, path, ...rest))
    const host = await open()
    assert.match(await host.command("status"), new RegExp(`unavailable.*${code}`))
    mock.mock.restore()
    assert.equal(await fs.readFile(shard, "utf8"), before)
    assert.deepEqual(await copies(shard), [])

    // Readable again: the same process picks the goal up where it was.
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.match(await host.command("status"), /finish the report/)
  })
}

test("a ledger that cannot be read does not count as an empty one", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("finish the report")
  await first.dispose()
  await fs.rm(shard)

  const openFile = fs.open
  const mock = t.mock.method(fs, "open", async (path, ...rest) =>
    path === `${shard}.ledger.jsonl` ? failWith("EMFILE") : openFile.call(fs, path, ...rest))
  const host = await open()
  assert.match(await host.command("status"), /unavailable.*EMFILE/)
  mock.mock.restore()
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.match(await host.command("status"), /finish the report/)
})

test("a process whose goal files were deleted stops driving the goal", async (t) => {
  const { stateFilePath, open } = await workspace(t)
  const host = await open()
  await host.command("finish the report")
  await host.turn({ tool: "read", text: "Read the first file." })
  assert.equal(host.prompts.length, 1)

  await fs.rm(dirname(stateFilePath), { recursive: true, force: true })
  await host.turn({ tool: "read", text: "Read the second file." })
  assert.equal(host.prompts.length, 1, "no further continuation")
  assert.match(logText(host), /goal files were deleted while the goal was running/)

  // Another process can own the session now, and this one stays out of its way.
  const second = await open()
  await second.command("new work")
  await host.turn({ tool: "read", text: "Read the third file." })
  assert.equal(host.prompts.length, 1)
})

test("a lease reports whether its claim is still on disk", async (t) => {
  const { stateFilePath } = await workspace(t)
  const lease = await acquirePersistenceLease(stateFilePath)
  assert.equal(await lease.isHeld(), true)
  await fs.rm(dirname(stateFilePath), { recursive: true, force: true })
  assert.equal(await lease.isHeld(), false)
  const next = await acquirePersistenceLease(stateFilePath)
  assert.equal(await lease.isHeld(), false, "another owner's claim is not this one")
  assert.equal(await next.isHeld(), true)
  await next.release()
  assert.equal(await next.isHeld(), false)
})

test("a malformed goal in a valid file is copied and rebuilt from the ledger, paused", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("sequence first job; second job; third job")
  await first.dispose()
  const state = await readJSON(shard)
  state.goals[0].blockedReason = "x".repeat(2001)
  const damaged = JSON.stringify(state)
  await fs.writeFile(shard, damaged)

  const host = await open()
  assert.match(await host.status(), /first job/)
  const { goals, orderedSessions } = await readJSON(shard)
  assert.deepEqual(goals.map((goal) => goal.condition), ["first job", "second job", "third job"])
  assert.deepEqual(goals.map((goal) => goal.goalId), state.goals.map((goal) => goal.goalId))
  assert.deepEqual(goals.map((goal) => goal.stopped), [true, true, true])
  assert.deepEqual(goals.map((goal) => goal.focused), [true, false, false])
  assert.deepEqual(orderedSessions, [SESSION])
  const [copy, ...more] = await copies(shard)
  assert.deepEqual(more, [])
  assert.equal(await fs.readFile(join(dirname(shard), copy), "utf8"), damaged)
})

test("a cleared goal that is malformed in the file is not brought back", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("finish the report")
  const running = await readJSON(shard)
  await first.command("clear")
  await first.dispose()
  running.goals[0].condition = ""
  await fs.writeFile(shard, JSON.stringify(running))
  const host = await open()
  await host.command("status")
  assert.deepEqual((await readJSON(shard)).goals, [])
  assert.equal((await copies(shard)).length, 1)
})

for (const [name, extra] of [
  ["a session id that is a number", { goals: [{ sessionID: 7, condition: "x" }] }],
  ["a blank session id", { results: [{ sessionID: " ", condition: "x" }] }],
  ["archives that are an object", { archives: {} }],
  ["orderedSessions that is true", { orderedSessions: true }],
  ["an ordered session that is an object", { orderedSessions: [{}] }],
]) {
  test(`a shared state file with ${name} still migrates its good entries`, async (t) => {
    const { stateFilePath, open } = await workspace(t)
    const good = { sessionID: SESSION, condition: "keep me" }
    await fs.mkdir(dirname(stateFilePath), { recursive: true })
    await fs.writeFile(stateFilePath, JSON.stringify({
      version: 1, results: [], ...extra, goals: [good, ...(extra.goals || [])],
    }))
    const host = await open()
    assert.match(await host.command("status"), /keep me/)
  })
}

test("a long goal in a non-Latin script reaches the ledger and comes back from it", async (t) => {
  const { shard, open } = await workspace(t)
  const objective = "界".repeat(3900)
  const first = await open()
  await first.command(`${objective} --success "${"界".repeat(1900)}"`)
  await first.dispose()
  await fs.rm(shard)
  const host = await open()
  await host.command("status")
  const { goals } = await readJSON(shard)
  assert.equal(goals.length, 1)
  assert.equal(goals[0].condition, objective)
})

test("a parse error never puts the file's text in the log", async (t) => {
  const { shard, open } = await workspace(t)
  for (const [content, expected] of [
    ["password=hunter2-secret", /SyntaxError/],
    ['{"version":1,"hunter2-secret":"a" "b"}', /SyntaxError at position \d+/],
  ]) {
    await fs.mkdir(dirname(shard), { recursive: true })
    await fs.writeFile(shard, content)
    const host = await open()
    await host.command("status")
    assert.match(logText(host), expected)
    assert.doesNotMatch(logText(host), /hunter2|password/)
    await host.dispose()
  }
})

test("only the default goals folder gets a .gitignore, and only when the plugin creates it", async (t) => {
  const environment = { HOME: process.env.HOME, OPENCODE_GOAL_STATE_PATH: process.env.OPENCODE_GOAL_STATE_PATH, XDG_STATE_HOME: process.env.XDG_STATE_HOME }
  t.after(() => {
    for (const [name, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  const home = (await workspace(t)).directory
  process.env.HOME = home
  delete process.env.OPENCODE_GOAL_STATE_PATH
  delete process.env.XDG_STATE_HOME

  const start = async (options, prepare) => {
    const { directory, stateFilePath, open } = await workspace(t)
    await prepare?.(directory)
    const host = await open(options)
    assert.match(await host.command("finish the report"), /finish the report/)
    await host.dispose()
    return { directory, stateFilePath }
  }
  const ignoreFile = (directory) => join(directory, ".opencode", "goals", ".gitignore")

  const fresh = await start({ stateFilePath: undefined })
  assert.equal(await fs.readFile(ignoreFile(fresh.directory), "utf8"), "*\n")
  await assert.rejects(fs.stat(join(fresh.directory, ".opencode", ".gitignore")), { code: "ENOENT" })

  const existing = await start({ stateFilePath: undefined }, async (directory) => {
    await fs.mkdir(dirname(ignoreFile(directory)), { recursive: true })
    await fs.writeFile(ignoreFile(directory), "# mine\n")
  })
  assert.equal(await fs.readFile(ignoreFile(existing.directory), "utf8"), "# mine\n")

  const custom = await start({})
  await assert.rejects(fs.stat(join(dirname(custom.stateFilePath), ".gitignore")), { code: "ENOENT" })

  const writeFile = fs.writeFile
  t.mock.method(fs, "writeFile", async (path, ...rest) =>
    String(path).endsWith(".gitignore") ? failWith("ENOSPC") : writeFile.call(fs, path, ...rest))
  const failing = await start({ stateFilePath: undefined })
  await assert.rejects(fs.stat(ignoreFile(failing.directory)), { code: "ENOENT" })
})
