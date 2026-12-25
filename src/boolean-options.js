// Boolean options and their defaults, read the same way by the plugin core and
// the OpenCode 2 bridge.
export const BOOLEAN_PLUGIN_OPTIONS = Object.freeze({
  noInterruptOnUserMessage: false,
  noContinueWhileChildrenActive: false,
  persistState: true,
  registerCommand: true,
  registerTools: true,
  registerAgents: true,
  sessionTitleStatus: false,
  allowGoalExecutionFromPlan: false,
  completionAudit: false,
  lifecycleMessages: true,
  auditMessages: true,
})

/** The value an option will have, and `source`: "unset", "boolean", "text" or "invalid". */
export function readBooleanOption(name, given) {
  if (given === undefined || given === null) return { value: BOOLEAN_PLUGIN_OPTIONS[name], source: "unset" }
  if (typeof given === "boolean") return { value: given, source: "boolean" }
  const word = typeof given === "string" ? given.trim().toLowerCase() : ""
  if (word === "true" || word === "false") return { value: word === "true", source: "text" }
  // Never switch an audit off because its value was written oddly.
  return { value: name === "completionAudit" ? Boolean(given) : BOOLEAN_PLUGIN_OPTIONS[name], source: "invalid" }
}
