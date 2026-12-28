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
  const directory = `/v2-review-${++hosts}`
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
    emit, log, cleanup, directory, rows: transcript,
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

// What OpenCode 2.6 does with a session created under a `parentID`: it takes the
// parent session's permissions, and when it goes idle its last text is posted to
// the parent, which wakes up, before `session.wait` returns.
async function hostWithReportingChildren(verdict) {
  const sessions = new Map()
  const seen = { woken: 0 }
  const h = await fakeHost({ completionAudit: true }, {
    create: async (input) => {
      const id = `ses_audit_${sessions.size}_${hosts}`
      const record = {
        id,
        parentID: input.parentID,
        permissions: input.permissions ?? (input.parentID ? [{ action: "*", resource: "*", effect: "allow" }] : undefined),
        metadata: input.metadata,
      }
      sessions.set(id, record)
      h.emit("session.created", { sessionID: id, parentID: input.parentID })
      return record
    },
    wait: async ({ sessionID }) => {
      h.start(sessionID)
      h.step(sessionID, verdict)
      h.ok(sessionID)
      const { parentID } = sessions.get(sessionID)
      if (!parentID) return
      seen.woken += 1
      h.rows(parentID).push({ id: `syn_${sessionID}`, type: "synthetic", text: verdict })
      h.start(parentID)
    },
  })
  return { h, sessions, seen }
}

for (const verdict of ["[audit:approved]", "the test file is missing\n[audit:rejected]"]) {
  test(`a verifier neither wakes its parent nor takes its permissions: ${verdict.split("\n").at(-1)}`, async () => {
    const { h, sessions, seen } = await hostWithReportingChildren(verdict)
    try {
      await sleep(2200) // the verifier is confirmed two seconds after startup
      await h.goal("ses_v", "ship")
      h.start("ses_v")
      h.step("ses_v", DONE)
      h.ok("ses_v")
      await waitFor(() => !h.state("ses_v") || h.state("ses_v").stopped, "verdict applied")
      assert.equal(sessions.size, 1)
      const [child] = sessions.values()
      assert.equal(child.permissions, undefined, "the parent session's permissions stay out")
      assert.equal(child.metadata["opencode-goal-plugin"].parentSessionID, "ses_v")
      assert.equal(seen.woken, 0, "the verdict is not posted to the parent")
    } finally { await h.cleanup() }
  })
}

// Runs setup with a stub core and reports what the bridge did with the options.
async function bridgeWith(options) {
  let configs = 0, transforms = 0
  const cleanup = await createV2Setup(async () => ({
    config: async (config) => { configs += 1; config.agent["goal-verify"] ||= { prompt: "p" } },
    event: async () => {},
  }))({
    options, location: { directory: `/flags-${++hosts}` },
    session: { hook: async () => ({}) }, tool: { hook: async () => ({}) }, command: { transform: async () => ({}) },
    agent: { transform: async () => { transforms += 1; return {} }, get: async () => null },
    event: { subscribe: async function* () {} },
  })
  return { cleanup, counts: () => ({ configs, transforms }) }
}

test("the bridge reads on/off options the way the core does", async () => {
  const cases = [
    [{}, { configs: 1, transforms: 1 }],
    [{ registerAgents: "false" }, { configs: 1, transforms: 0 }],
    [{ registerAgents: null }, { configs: 1, transforms: 1 }],
    [{ registerAgents: 0 }, { configs: 1, transforms: 1 }],
    // The second config call is the late check that nobody replaced the verifier.
    [{ completionAudit: true }, { configs: 2, transforms: 1 }],
    [{ completionAudit: " TRUE " }, { configs: 2, transforms: 1 }],
    [{ completionAudit: "yes" }, { configs: 2, transforms: 1 }],
    [{ completionAudit: "false" }, { configs: 1, transforms: 1 }],
  ]
  const running = []
  for (const [options] of cases) running.push(await bridgeWith(options))
  try {
    await sleep(2200)
    running.forEach((bridge, index) =>
      assert.deepEqual(bridge.counts(), cases[index][1], JSON.stringify(cases[index][0])))
  } finally { for (const bridge of running) await bridge.cleanup() }

  for (const [completionAudit, refused] of [["false", false], [false, false], ["true", true], [true, true]]) {
    const client = createV2Client({
      session: { switchAgent: async () => {}, prompt: async () => ({ id: "m" }) },
      agent: { get: async () => ({ system: "someone else's", permissions: [] }) },
    }, createHostState(), { completionAudit })
    const result = await client.session.promptAsync({ sessionID: "s", agent: "goal-verify", text: "t" })
    assert.equal(Boolean(result.error), refused, JSON.stringify(completionAudit))
  }
})
