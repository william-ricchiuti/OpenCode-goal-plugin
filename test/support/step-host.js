import { GoalPlugin } from "../../src/goal-plugin.js"

/**
 * A stand-in for OpenCode 1 that keeps a transcript the way the real host does:
 * one assistant message per model step, linked to the user message that opened
 * the turn, with tool parts on the step that called the tool and the closing
 * text on a step of its own.
 */
export async function createStepHost({ options = {}, directory, client: clientOverrides = {}, sessionID = "session-1" } = {}) {
  const transcript = []
  const prompts = []
  const logs = []
  let counter = 0
  let turnUserID = ""
  let agent = "build"
  let hooks

  const append = (role, parts, info = {}) => {
    counter += 1
    const id = `msg-${String(counter).padStart(4, "0")}`
    for (const part of parts) Object.assign(part, { messageID: id, sessionID })
    const entry = { info: { id, role, sessionID, ...info }, parts }
    transcript.push(entry)
    return entry
  }

  // The host appends the user message, then runs chat.message on its live parts.
  const admit = async (parts) => {
    const entry = append("user", parts)
    turnUserID = entry.info.id
    await hooks["chat.message"](
      { sessionID, messageID: entry.info.id, agent },
      { message: entry.info, parts: entry.parts },
    )
  }

  const client = {
    app: { log: async (input) => void logs.push(input) },
    session: {
      messages: async () => ({ data: structuredClone(transcript) }),
      get: async () => ({ data: { id: sessionID } }),
      abort: async () => ({}),
      promptAsync: async (input) => {
        const parts = input.body?.parts || input.parts
        prompts.push(parts.map((part) => part.text).join("\n"))
        await admit(parts)
        return {}
      },
      ...clientOverrides,
    },
  }
  hooks = await GoalPlugin({ client, directory }, { persistState: false, minDelayMs: 1, ...options })

  const event = (type, properties) => hooks.event({ event: { type, properties: { sessionID, ...properties } } })

  let eventCounter = 0
  const publish = (type, properties) => {
    eventCounter += 1
    const id = `evt-${eventCounter}`
    void hooks.event({ event: { id, type, properties: { sessionID, ...properties } } })
  }

  return {
    hooks,
    logs,
    prompts,
    sessionID,
    transcript,
    event,
    setAgent(next) {
      agent = next
    },
    /** Run `/goal <args>` and return the text the model receives. */
    async command(args) {
      const output = { parts: [{ type: "text", text: args }] }
      await hooks["command.execute.before"]({ command: "goal", sessionID, arguments: args }, output)
      const text = output.parts.map((part) => part.text || "").join("\n")
      await admit(output.parts)
      return text
    },
    /** An ordinary human message. */
    user: (text) => admit([{ type: "text", text }]),
    /**
     * Append one model step without ending the turn. Like OpenCode 1, it reports
     * the step with no usage first and its usage once the step's tools are done;
     * `during` runs in between, for goal tools called in that step.
     */
    async step({ text, tool, during, cost = 0, tokens = {} } = {}) {
      const parts = []
      if (tool) parts.push({ type: "tool", tool, callID: `call-${counter}`, state: { status: "completed" } })
      if (text !== undefined) parts.push({ type: "text", text })
      const entry = append("assistant", parts, {
        parentID: turnUserID,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      })
      await event("message.updated", { info: structuredClone(entry.info) })
      await during?.()
      Object.assign(entry.info, { cost, tokens: { ...entry.info.tokens, input: 1000, output: 100, ...tokens } })
      await event("message.updated", { info: structuredClone(entry.info) })
      return entry
    },
    idle: () => event("session.status", { status: { type: "idle" } }),
    /** Publish an event the way the real host does: with an id, not awaited. */
    publish,
    busy: () => publish("session.status", { status: { type: "busy" } }),
    /** The real host ends a turn with two idle events, back to back. */
    async hostIdle(settleMs = 40) {
      publish("session.status", { status: { type: "idle" } })
      publish("session.idle", {})
      await new Promise((resolve) => setTimeout(resolve, settleMs))
    },
    /** One turn as the real host reports it: busy, its steps, two idles. */
    async hostTurn(...steps) {
      this.busy()
      for (const step of steps) await this.step(step)
      await this.hostIdle()
    },
    lastUser: () => transcript.filter((entry) => entry.info.role === "user").at(-1),
    /** Write a message the host makes itself, which never passes chat.message. */
    hostMessage(role, parts, info) {
      const entry = append(role, parts, info)
      if (role === "user") turnUserID = entry.info.id
      publish("message.updated", { info: structuredClone(entry.info) })
      return entry
    },
    /** OpenCode 1's compaction: a user message, a summary, then an event. */
    compact({ replay } = {}) {
      const request = this.hostMessage("user", [{ type: "compaction", auto: true }])
      this.hostMessage("assistant", [{ type: "text", text: "Summary." }], {
        parentID: request.info.id,
        summary: true,
        mode: "compaction",
      })
      if (replay) this.hostMessage("user", structuredClone(replay.parts))
      publish("session.compacted", {})
    },
    /** One whole turn: its steps, then the idle event that ends it. */
    async turn(...steps) {
      for (const step of steps) await this.step(step)
      await this.idle()
    },
    async tool(name, args = {}) {
      const result = await hooks.tool[name].execute(args, { sessionID, agent })
      return typeof result === "string" ? JSON.parse(result) : result
    },
    async status() {
      return (await this.tool("goal_status")).message
    },
    /** The system prompt as the host sends it: its own array, edited or not. */
    async systemPrompt(blocks = ["You are a coding agent."]) {
      const system = [...blocks]
      await hooks["experimental.chat.system.transform"]({ sessionID, model: {} }, { system })
      return system
    },
    dispose: () => hooks.dispose(),
  }
}
