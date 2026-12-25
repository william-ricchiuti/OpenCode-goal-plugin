import assert from "node:assert/strict"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { testInternals } from "../src/goal-plugin.js"
import { createStepHost } from "./support/step-host.js"

const { buildSessionTitle, normalizeOptions, parseGoalArguments } = testInternals

async function hostFor(t, options) {
  const host = await createStepHost(options)
  t.after(() => host.dispose())
  return host
}

const parse = (text) => parseGoalArguments(text, normalizeOptions())

test("a quoted value after = stays in one piece", () => {
  for (const text of [`ship it --success="tests pass and docs" now`, `ship it --success='tests pass and docs' now`]) {
    const parsed = parse(text)
    assert.deepEqual(parsed.errors, [])
    assert.equal(parsed.meta.successCriteria, "tests pass and docs")
    assert.equal(parsed.condition, "ship it now")
  }
})

test("curly quotes and dashes from a phone keyboard work for flags", () => {
  const parsed = parse("ship it —success “tests pass and docs” –max-turns 4 —constraints=“no new deps”")
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.condition, "ship it")
  assert.equal(parsed.meta.successCriteria, "tests pass and docs")
  assert.equal(parsed.meta.constraints, "no new deps")
  assert.equal(parsed.options.maxTurns, 4)
  assert.equal(parse("“run --max-turns 3 as text”").condition, "run --max-turns 3 as text")

  for (const text of ["fix the parser — then the lexer", "fix it —quickly", "keep ```—max-turns 3 “x”``` as is"]) {
    const plain = parse(text)
    assert.deepEqual(plain.errors, [], text)
    assert.equal(plain.condition, text.replaceAll("```", ""))
  }
})

test("sequence and edit see a flag typed with a phone dash", async (t) => {
  const host = await hostFor(t)
  await host.command("ship it")
  assert.match(await host.command("edit ship it all —max-turns 20"), /so --max-turns would have no effect/)
  assert.match(await host.command("sequence a; b —max-cost 2"), /so --max-cost would have no effect/)
  assert.match(await host.status(), /Active goal: ship it\n/)
})

test("a newline or tab after a command word is not a new goal", async (t) => {
  const host = await hostFor(t)
  await host.command("first")
  assert.match(await host.command("add\nsecond"), /Added and focused new goal: second/)
  assert.match(await host.command("focus\t1"), /Focused goal: first/)
  assert.match(await host.command("edit\nfirst, better"), /Goal objective updated: first, better/)
  assert.match(await host.command("list"), /Goals \(2\)/)
  for (const word of ["sequence", "sisyphus"]) {
    await host.command(`${word}\none\ntwo`)
    assert.match(await host.status(), /Active goal: one\n/, word)
  }
  await host.command("additional tests")
  assert.match(await host.status(), /Active goal: additional tests\n/)
})

test("sequence keeps separators inside quotes and code fences", async (t) => {
  const host = await hostFor(t)
  await host.command('sequence "one; two"; run ```a; b\nc``` now; say “x; y” twice\nuse a 5" bolt; and a 6" bolt; don\'t stop; it\'s done')
  const list = await host.command("list")
  assert.match(list, /Goals \(7\)/)
  assert.match(list, /1\. \[focused\] one; two —/)
  assert.match(list, /run ```a; b\nc``` now —/)
  assert.match(list, /say “x; y” twice —/)
  assert.match(list, /use a 5" bolt —/)
  assert.match(list, /don't stop —/)
})

test("objective text is kept as typed", async (t) => {
  for (const text of ['rename "foo bar" to "baz"', "first line\n  - indented\n\n  - more", "say 'a b'  twice"]) {
    assert.equal(parse(text).condition, text)
    assert.equal(parse(`${text} --max-turns 3`).condition, text)
  }
  assert.equal(parse('"ship the release" --max-turns 3').condition, "ship the release")
  assert.equal(parse("top\n--max-turns 3\nbottom").condition, "top\nbottom")

  const host = await hostFor(t)
  await host.command("ship it")
  await host.command('edit "a b" and "c d"')
  assert.match(await host.status(), /Active goal: "a b" and "c d"\n/)
  await host.command('edit "a b"')
  assert.match(await host.status(), /Active goal: a b\n/)
})

test("with only background goals left, messages point to list and focus", async (t) => {
  const host = await hostFor(t)
  await host.command("first")
  await host.command("add second")
  await host.tool("goal_complete", { summary: "done", evidence: "tests pass" })
  assert.match(await host.command("list"), /Goals \(1\)/)
  for (const word of ["resume", "pause", "edit something else"]) {
    const reply = await host.command(word)
    assert.match(reply, /1 goal is waiting in the background/, word)
    assert.match(reply, /\/goal list/, word)
    assert.match(reply, /\/goal focus <number>/, word)
  }
})

const warnings = (host) => host.logs.filter((entry) => entry.body.level === "warn").map((entry) => entry.body.message)

test("unusable plugin options are named in one warning", async (t) => {
  const host = await hostFor(t, {
    options: { maxTurns: "lots", maxTurn: 5, agentGoalAuthority: "readonly", registerTools: "yes", sdkShape: "round", auditMessenger: 3 },
  })
  assert.equal(warnings(host).length, 1)
  const [message] = warnings(host)
  assert.match(message, /maxTurns: "lots" is not valid, using 10/)
  assert.match(message, /maxTurn: unknown option, ignored/)
  assert.match(message, /agentGoalAuthority: "readonly" is not valid, using "status"/)
  assert.match(message, /registerTools: "yes" is not valid, using true/)
  assert.match(message, /sdkShape: "round" is not valid/)
  assert.match(message, /auditMessenger: 3 is not valid/)

  await host.command("ship it")
  const refused = await host.tool("goal_set", { objective: "something else" })
  assert.equal(refused.ok, false)
  assert.match(await host.status(), /Active goal: ship it\n/)
})

test("usable plugin options give no warning", async (t) => {
  const host = await hostFor(t, {
    options: { maxTurns: 5, maxTokens: "9000", maxCostUsd: 0, restrictedAgents: [], agentGoalAuthority: "full", completionAudit: false, commandName: "goal" },
  })
  assert.deepEqual(warnings(host), [])
})

test('persistState: "false" writes nothing and says so', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "goal-typed-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const host = await hostFor(t, { directory, options: { persistState: "false" } })
  await host.command("ship it")
  assert.deepEqual(await readdir(directory), [])
  assert.match(warnings(host).join(), /persistState: "false" is text, read as false/)
})

test("a log that fails does not stop the plugin from starting", async (t) => {
  const { GoalPlugin } = await import("../src/goal-plugin.js")
  t.mock.method(console, "warn", () => {})
  const client = { app: { log() { throw new Error("no log") } }, session: { messages: async () => ({ data: [] }) } }
  const hooks = await GoalPlugin({ client }, { persistState: false, bogus: 1 })
  await hooks.dispose()
})

test("help lists the commands and changes nothing", async (t) => {
  const host = await hostFor(t)
  await host.command("ship it")
  for (const word of ["help", "Help", "--help", "-h"]) {
    const reply = await host.command(word)
    for (const expected of ["status", "sequence", "focus", "--max-turns", "--success"]) assert.ok(reply.includes(expected), expected)
    assert.match(await host.status(), /Active goal: ship it\n/)
  }
  await host.command("help users log in")
  assert.match(await host.status(), /Active goal: help users log in\n/)
})

test("small cost limits are shown in full", async (t) => {
  const host = await hostFor(t)
  assert.match(await host.command("ship it --max-cost 0.004"), /\$0\.004 cost/)
  assert.match(await host.status(), /\/\$0\.004\n/)
  assert.match(await host.command("ship it --max-cost 0.5"), /\$0\.50 cost/)
  assert.match(await host.command("ship it --max-cost 2.5"), /\$2\.50 cost/)
})

test("an over-long objective gets its own heading", async (t) => {
  const host = await hostFor(t)
  const reply = await host.command("x".repeat(4001))
  assert.match(reply, /The goal text is too long\. Nothing was changed\./)
  assert.doesNotMatch(reply, /flags/)
})

test("a session title never ends in half an emoji", () => {
  for (let lead = 44; lead < 49; lead += 1) {
    const title = buildSessionTitle({
      condition: `${"x".repeat(lead)}😀😀😀`, turnCount: 0, totalTokens: 0, startedAt: 0, options: normalizeOptions(),
    })
    assert.doesNotMatch(title, /\p{Surrogate}/u) // isWellFormed() needs Node 20
  }
})
