import assert from "node:assert/strict"
import test from "node:test"
import { GoalPlugin, testInternals } from "../src/goal-plugin.js"
import { createHostState, createV2Client, createV2Setup } from "../src/v2-bridge.js"

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (check, label, ms = 4000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out: ${label}`)
    await sleep(10)
  }
}

let hosts = 0

// A fake OpenCode 2 host that keeps the real order: the prompt hook runs inside
// session.prompt, session.context starts at the last completed compaction, a
// finished turn writes an idle row, and events arrive on one shared stream.
async function fakeHost(options = {}, overrides = {}) {
  const directory = `/v2-order-${++hosts}`
  const hooks = {}, rows = {}, agents = new Map(), commands = new Map(), queue = [], log = []
  let count = 0
  let wake
  const id = (prefix) => `${prefix}_${hosts}_${++count}`
  const emit = (type, data, location = { directory }) => {
    queue.push({ id: id("evt"), type, data, ...(location ? { location } : {}) })
    wake?.()
  }
  const registration = async () => ({ dispose: async () => {} })
  const transcript = (sessionID) => (rows[sessionID] ||= [])
  const session = {
    hook: async (name, callback) => { (hooks[name] ||= []).push(callback); return registration() },
    context: async ({ sessionID }) => {
      const all = transcript(sessionID)
      const cut = all.findLastIndex((row) => row.type === "compaction" && row.status === "completed")
      return structuredClone(cut < 0 ? all : all.slice(cut))
    },
    prompt: async (input) => {
      const event = {
        sessionID: input.sessionID,
        messageID: id("msg"),
        prompt: structuredClone({ text: input.text, files: input.files }),
        metadata: structuredClone(input.metadata),
      }
      for (const hook of hooks.prompt || []) await hook(event)
      log.push({ name: "prompt", input })
      transcript(input.sessionID).push({ id: event.messageID, type: "user", ...event.prompt, metadata: event.metadata })
      return { id: event.messageID, sessionID: input.sessionID }
    },
    get: async ({ sessionID }) => ({ id: sessionID, title: "t" }),
    create: async (input) => {
      log.push({ name: "create", input })
      const child = id("ses_child")
      emit("session.created", { sessionID: child, parentID: input.parentID })
      return { id: child, parentID: input.parentID }
    },
    update: async () => {},
    interrupt: async () => ({ interrupted: true }),
    switchAgent: async () => {},
    list: async () => ({ data: [], cursor: {} }),
    wait: async () => {},
    remove: async () => {},
    ...overrides,
  }
  const cleanup = await createV2Setup(GoalPlugin)({
    options: { persistState: false, minDelayMs: 0, ...options },
    location: { directory },
    session,
    tool: { hook: registration, transform: registration },
    agent: {
      transform: async (callback) => {
        callback({
          get: (name) => agents.get(name),
          update: (name, patch) => {
            const agent = agents.get(name) || { id: name, permissions: [] }
            patch(agent)
            agents.set(name, agent)
          },
        })
        return registration()
      },
      get: async ({ agentID }) => ({ location: { directory }, data: agents.get(agentID) }),
    },
    command: {
      transform: async (callback) => { callback({ add: (entry) => commands.set(entry.name, entry) }); return registration() },
      list: async () => ({ data: [...commands.values()] }),
    },
    event: {
      subscribe: async function* ({ signal }) {
        while (!signal.aborted) {
          while (queue.length) yield queue.shift()
          await new Promise((resolve) => { wake = resolve; signal.addEventListener("abort", resolve, { once: true }) })
        }
      },
    },
  })
  return {
    emit, log, cleanup, directory,
    goal: (sessionID, text, extra = {}) => commands.get("goal").execute({ sessionID, prompt: { text, ...extra } }),
    start: (sessionID) => emit("session.execution.started", { sessionID }),
    step: (sessionID, text, tool = false) => {
      const messageID = id("msg")
      const tokens = { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } }
      emit("session.step.started", { sessionID, assistantMessageID: messageID, agent: "build" })
      transcript(sessionID).push({
        id: messageID, type: "assistant", agent: "build", tokens, cost: 0,
        content: tool ? [{ type: "tool", id: `call_${messageID}`, name: "shell" }] : [{ type: "text", text }],
      })
      emit("session.step.ended", { sessionID, assistantMessageID: messageID, tokens, cost: 0 })
    },
    compact: (sessionID) => {
      transcript(sessionID).push({ id: id("msg"), type: "compaction", status: "completed", summary: "s" })
      emit("session.compaction.ended", { sessionID })
    },
    ok: (sessionID) => {
      transcript(sessionID).push({ id: id("msg"), type: "idle", outcome: "succeeded" })
      emit("session.execution.succeeded", { sessionID })
    },
    prompts: (sessionID) => log.filter((entry) => entry.name === "prompt" && entry.input.sessionID === sessionID),
    state: (sessionID) => testInternals.listSessionGoals(sessionID)[0],
  }
}

const DONE = "x\n[goal:evidence] npm test passes, 3 of 3\n[goal:complete]"

test("a goal keeps running when its first turn is compacted", async () => {
  const h = await fakeHost()
  try {
    await h.goal("ses_1", "ship the release")
    h.start("ses_1")
    h.step("ses_1", "edited three files")
    h.compact("ses_1")
    h.step("ses_1", "did the second part, more remains")
    h.ok("ses_1")
    await waitFor(() => h.prompts("ses_1").length === 2, "continuation after compaction")
  } finally { await h.cleanup() }
})

test("tools used before a compaction still count as progress", async () => {
  const h = await fakeHost({ noToolCallTurnsBeforePause: 2 })
  try {
    await h.goal("ses_2", "ship")
    for (let turn = 0; turn < 5; turn++) {
      h.start("ses_2")
      h.step("ses_2", "", true)
      h.compact("ses_2")
      h.step("ses_2", `turn ${turn}: edited more files, different text ${"abcdefgh"[turn].repeat(20)}`)
      h.ok("ses_2")
      await waitFor(() => h.prompts("ses_2").length === turn + 2, `turn ${turn}: ${h.state("ses_2")?.lastStatus}`)
    }
    assert.equal(h.state("ses_2").stopped, false)
  } finally { await h.cleanup() }
})

test("a verifier holds up neither other sessions nor a stop in its own", async () => {
  let release
  const h = await fakeHost(
    { completionAudit: true },
    { wait: () => new Promise((resolve) => { release = resolve }) },
  )
  try {
    await sleep(2200) // the verifier is confirmed two seconds after startup
    for (const id of ["ses_a", "ses_b", "ses_c"]) await h.goal(id, "ship")
    h.start("ses_a")
    h.step("ses_a", DONE)
    h.ok("ses_a")
    await waitFor(() => release, "verifier started")
    h.start("ses_b")
    h.step("ses_b", "part one")
    h.ok("ses_b")
    h.start("ses_c")
    h.emit("session.execution.interrupted", { sessionID: "ses_c", reason: "user" })
    await waitFor(() => h.prompts("ses_b").length === 2, "B continued", 1500)
    await waitFor(() => h.state("ses_c").stopped, "Stop reached C", 1500)
    h.emit("session.execution.interrupted", { sessionID: "ses_a", reason: "user" })
    await waitFor(() => h.state("ses_a").stopped, "Stop reached A during its own verifier", 1500)
    assert.equal(h.state("ses_a").stopReason, "user interrupted")
    assert.equal(h.log.find((entry) => entry.name === "create").input.parentID, "ses_a")
    const started = Date.now()
    await h.cleanup()
    assert.ok(Date.now() - started < 3000, "dispose does not wait for a stuck verifier")
  } finally { release?.(); await h.cleanup() }
})

test("events of one session stay in order, and a deleted session's queue is dropped", async () => {
  const seen = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let push
  const events = []
  const cleanup = await createV2Setup(async () => ({
    config: async () => {},
    event: async ({ event }) => {
      seen.push(`${event.properties.sessionID}:${event.type}`)
      if (event.properties.sessionID === "slow" && event.type === "session.error") await gate
    },
  }))({
    options: {}, location: { directory: "/lanes" },
    session: { hook: async () => ({}) }, tool: { hook: async () => ({}) },
    agent: { transform: async () => ({}) }, command: { transform: async () => ({}) },
    event: { subscribe: async function* ({ signal }) {
      while (!signal.aborted) {
        while (events.length) yield events.shift()
        await new Promise((resolve) => { push = resolve; signal.addEventListener("abort", resolve, { once: true }) })
      }
    } },
  })
  const emit = (type, sessionID) => { events.push({ id: `${type}-${sessionID}`, type, data: { sessionID } }); push?.() }
  try {
    emit("session.execution.failed", "slow")
    emit("session.compaction.ended", "slow")
    emit("session.execution.started", "fast")
    emit("session.compaction.ended", "fast")
    await waitFor(() => seen.length >= 3, "fast session served")
    assert.deepEqual(seen.filter((entry) => entry.startsWith("fast")), ["fast:session.status", "fast:session.compacted"])
    emit("session.deleted", "slow")
    await sleep(20)
    release()
    await sleep(20)
    assert.deepEqual(seen.filter((entry) => entry.startsWith("slow")), ["slow:session.error"])
  } finally { release(); await cleanup() }
})

test("audit children are created under their parent, also on hosts that refuse the field", async () => {
  const inputs = []
  const client = createV2Client({
    session: {
      create: async (input) => {
        inputs.push(input)
        if ("parentID" in input) throw new Error("unknown field parentID")
        return { id: "child" }
      },
    },
  }, createHostState(), {})
  const created = await client.session.create({ title: "audit", parentID: "parent" })
  assert.equal(created.parentID, "parent")
  assert.equal(inputs.length, 2)
  assert.equal(inputs[0].parentID, "parent")
  assert.equal(inputs[1].metadata["opencode-goal-plugin"].parentSessionID, "parent")
})

test("/goal passes mentioned agents and skills on with work, not with a report", async () => {
  const h = await fakeHost()
  try {
    const extra = { agents: [{ name: "explorer" }], skills: [{ id: "release" }] }
    await h.goal("ses_d", "ship with @explorer", extra)
    await h.goal("ses_d", "status", extra)
    const [work, report] = h.prompts("ses_d").map((entry) => entry.input)
    assert.deepEqual(work.agents, extra.agents)
    assert.deepEqual(work.skills, extra.skills)
    assert.equal("agents" in report, false)
    assert.equal("skills" in report, false)
  } finally { await h.cleanup() }
})

test("a goal pauses with a plain reason when its session moves to another folder", async () => {
  const h = await fakeHost()
  try {
    await h.goal("ses_m", "ship")
    h.start("ses_m")
    h.emit("session.moved", { sessionID: "ses_m", location: { directory: h.directory } }, null)
    h.step("ses_m", "one")
    await sleep(50)
    assert.equal(h.state("ses_m").stopped, false, "a move within the folder changes nothing")
    h.emit("session.moved", { sessionID: "ses_m", location: { directory: "/elsewhere" } }, { directory: "/elsewhere" })
    await waitFor(() => h.state("ses_m").stopped, "paused on move")
    assert.match(h.state("ses_m").lastStatus, /session moved to another folder/)
  } finally { await h.cleanup() }
})

for (const [label, type, data] of [
  ["fails", "session.execution.failed", { error: { type: "ProviderError", message: "boom" } }],
  ["is interrupted", "session.execution.interrupted", { reason: "user" }],
  ["is deleted", "session.deleted", {}],
]) {
  test(`a goal waiting for a child continues when the child ${label}`, async () => {
    const active = { ses_kid: { type: "busy" } }
    const h = await fakeHost({ noContinueWhileChildrenActive: true }, { active: async () => ({ ...active }) })
    try {
      await h.goal("ses_p", "ship")
      h.start("ses_p")
      h.emit("session.created", { sessionID: "ses_kid", parentID: "ses_p" })
      h.start("ses_kid")
      h.step("ses_p", "started a child, more remains")
      h.ok("ses_p")
      await sleep(150)
      assert.equal(h.prompts("ses_p").length, 1, "waits while the child runs")
      delete active.ses_kid
      h.emit(type, { sessionID: "ses_kid", ...data })
      await waitFor(() => h.prompts("ses_p").length === 2, "parent continued", 1500)
      assert.equal(h.state("ses_p").stopped, false)
    } finally { await h.cleanup() }
  })
}
