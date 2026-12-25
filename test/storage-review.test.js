import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { createStepHost } from "./support/step-host.js"

const SESSION = "session-1"
const readJSON = async (path) => JSON.parse(await fs.readFile(path, "utf8"))
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function workspace(t) {
  const directory = await fs.mkdtemp(join(tmpdir(), "goal-storage-"))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const stateFilePath = join(directory, "goals", "state.json")
  const open = async (options = {}) => {
    const host = await createStepHost({
      directory,
      options: { persistState: true, stateFilePath, lifecycleMessages: false, ...options },
    })
    t.after(() => host.dispose())
    return host
  }
  const shard = join(`${stateFilePath}.sessions`, createHash("sha256").update(SESSION).digest("hex"), "state.json")
  return { directory, shard, open }
}

for (const blocker of ["ledger", "state"]) {
  test(`an old home ${blocker} file that cannot be read does not lock projects out`, async (t) => {
    const { directory, open } = await workspace(t)
    const names = ["HOME", "OPENCODE_GOAL_STATE_PATH", "XDG_STATE_HOME"]
    const saved = names.map((name) => process.env[name])
    t.after(() => names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    }))
    process.env.HOME = join(directory, "home")
    delete process.env.OPENCODE_GOAL_STATE_PATH
    delete process.env.XDG_STATE_HOME
    const old = join(directory, "home", ".opencode-goal-plugin", "state.json")
    await fs.mkdir(dirname(old), { recursive: true })
    await fs.writeFile(old, JSON.stringify({ version: 1, goals: [], results: [] }))
    if (blocker === "ledger") await fs.mkdir(`${old}.ledger.jsonl`)
    else {
      const readFile = fs.readFile
      t.mock.method(fs, "readFile", async (path, ...rest) => {
        if (path === old) throw Object.assign(new Error("EACCES: injected"), { code: "EACCES" })
        return readFile.call(fs, path, ...rest)
      })
    }
    const host = await open({ stateFilePath: undefined })
    assert.match(await host.command("finish the report"), /New active goal/)
    assert.ok(await fs.stat(old), "the old file stays where it was")
  })
}

test("a retried load does not add another copy of a partly invalid file", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("finish the report")
  await first.dispose()
  const state = await readJSON(shard)
  state.results = [{ sessionID: SESSION, condition: "" }]
  await fs.writeFile(shard, JSON.stringify(state))
  const ledger = `${shard}.ledger.jsonl`
  await fs.rename(ledger, `${ledger}.aside`)
  await fs.mkdir(ledger)

  const host = await open()
  const copies = async () => (await fs.readdir(dirname(shard))).filter((name) => name.includes(".corrupt.")).length
  for (let index = 0; index < 3; index += 1) {
    assert.match(await host.command("status"), /unavailable.*EISDIR/)
    await wait(270)
  }
  assert.equal(await copies(), 0)
  await fs.rmdir(ledger)
  await fs.rename(`${ledger}.aside`, ledger)
  assert.match(await host.command("status"), /finish the report/)
  assert.equal(await copies(), 1)
})

test("a goal the state file had ended is not restored because another entry is invalid", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("old goal")
  const ledger = `${shard}.ledger.jsonl`
  await fs.rename(ledger, `${ledger}.aside`)
  await fs.mkdir(ledger)
  await first.command("clear")
  await fs.rmdir(ledger)
  await fs.rename(`${ledger}.aside`, ledger)
  await first.command("new goal")
  await first.dispose()
  const state = await readJSON(shard)
  assert.equal(state.goals.length, 1)
  state.results = [{ sessionID: SESSION, condition: "" }]
  await fs.writeFile(shard, JSON.stringify(state))

  const host = await open()
  await host.command("status")
  assert.deepEqual((await readJSON(shard)).goals.map((goal) => goal.condition), ["new goal"])
})

test("a goal that lost its id is not doubled when another goal is restored", async (t) => {
  const { shard, open } = await workspace(t)
  const first = await open()
  await first.command("sequence first job; second job")
  await first.dispose()
  const state = await readJSON(shard)
  delete state.goals[0].goalId
  state.goals[1].blockedReason = "x".repeat(2001)
  await fs.writeFile(shard, JSON.stringify(state))
  const host = await open()
  await host.command("status")
  assert.deepEqual((await readJSON(shard)).goals.map((goal) => goal.condition).sort(), ["first job", "second job"])
})

test("a hook that runs while a lost lease is released does not cost the saved goal", async (t) => {
  const { shard, open } = await workspace(t)
  const host = await open()
  await host.command("finish the report")
  await host.turn({ tool: "read", text: "Read the first file." })
  const claims = `${shard}.lock.claims-v2`
  const [claim] = await fs.readdir(claims)
  await fs.unlink(join(claims, claim))

  // The second look at the claim is the release. Hold it, as a slow disk would.
  const lstat = fs.lstat
  let looks = 0
  let racing
  const mock = t.mock.method(fs, "lstat", async (path, ...rest) => {
    if (path === join(claims, claim) && (looks += 1) === 2) {
      racing = host.event("message.updated", { info: { id: "msg-x", role: "assistant", sessionID: SESSION } })
      await wait(200)
    }
    return lstat.call(fs, path, ...rest)
  })
  await host.turn({ tool: "read", text: "Read the second file." })
  await racing
  mock.mock.restore()
  assert.equal(looks, 2)
  await wait(300)
  assert.match(await host.command("status"), /finish the report/)
  assert.equal((await readJSON(shard)).goals.length, 1)
})
