import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const repository = fileURLToPath(new URL("..", import.meta.url))
const root = await mkdtemp(join(tmpdir(), "opencode-goal-plugin-mutations-"))

// A mutant that makes the suite hang is caught too, but must not hang the gate.
const MUTANT_TIMEOUT_MS = 120_000

function matchCheckoutNewlines(value, source) {
  const newline = source.includes("\r\n") ? "\r\n" : "\n"
  return value.replace(/\r?\n/g, newline)
}

// An anchor may be a literal string or a RegExp, and `to` may be a replacement
// string or a function receiving the match.
//
// Prefer a RegExp whenever the anchored line carries a value that legitimately
// grows — a set's members, a list of names, an enumeration. A literal anchor
// pins that value, so the next honest edit to it silently detaches the mutant
// and the contract fails as if a safety property had broken. Anchor on the
// declaration and mutate relative to the match instead.
//
// Literal anchors remain right for pinned *logic* — a comparison, a call, an
// assignment — where a change to the line genuinely should force someone to
// re-examine whether the mutant still expresses the property under test.
//
// RegExp anchors are matched against the file as checked out, so keep them to a
// single line; a literal anchor spanning lines is normalised for CRLF, a RegExp
// is not.
function locateMutation(mutant, original) {
  if (mutant.from instanceof RegExp) {
    const flags = mutant.from.flags.includes("g")
      ? mutant.from.flags
      : `${mutant.from.flags}g`
    const pattern = new RegExp(mutant.from.source, flags)
    return {
      occurrences: [...original.matchAll(pattern)].length,
      mutate: () => original.replace(pattern, mutant.to),
    }
  }
  const from = matchCheckoutNewlines(mutant.from, original)
  const to =
    typeof mutant.to === "function" ? mutant.to : matchCheckoutNewlines(mutant.to, original)
  return {
    occurrences: original.split(from).length - 1,
    mutate: () => original.replace(from, to),
  }
}

function staleAnchorMessage(mutant, occurrences) {
  if (occurrences === 0) {
    return (
      `${mutant.name}: mutation anchor no longer matches anything in ${mutant.file}.\n` +
      `This is a stale anchor, not a failed safety property: the source moved on and the\n` +
      `mutant no longer points at it. Update this mutant in scripts/mutation-contract.mjs to\n` +
      `match the current source. Note the property it guards is UNVERIFIED until you do.\n` +
      `If the anchored value is one that legitimately changes over time, re-anchor it on the\n` +
      `surrounding declaration with a RegExp so the next edit does not detach it again.`
    )
  }
  return (
    `${mutant.name}: mutation anchor matches ${mutant.file} ${occurrences} times and must\n` +
    `match exactly once. Tighten the anchor in scripts/mutation-contract.mjs so it selects a\n` +
    `single site — mutating several at once does not prove which one the test caught.`
  )
}

const mutants = [
  {
    name: "V2 failed agent switches never submit prompts",
    file: "src/v2-bridge.js",
    from: "      await session.switchAgent({ sessionID, agent })",
    to: "      await session.switchAgent({ sessionID, agent }).catch(() => {})",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "V2 verifier ownership is confirmed at submission",
    file: "src/v2-bridge.js",
    from: "        await assertVerifierOwnership(ctx, agent)",
    to: "        void 0",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "verifier integrity failures reject under failurePolicy approve",
    file: "src/goal-plugin.js",
    from: "      if (response?.error?.code === VERIFIER_INTEGRITY_ERROR_CODE) {",
    to: "      if (false) {",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "verifier config rejection revokes previous readiness",
    file: "src/goal-plugin.js",
    from: "      if (pluginOptions.completionAudit) verifierRegistrationReady = false",
    to: "      if (pluginOptions.completionAudit) verifierRegistrationReady = true",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "V2 synchronous audit waits for execution",
    file: "src/v2-bridge.js",
    from: "            await session.wait({ sessionID })",
    to: "            void 0",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "V2 child deletion maps the available remove operation",
    file: "src/v2-bridge.js",
    from: "            async delete(input) {",
    to: "            async remove(input) {",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "V2 location replacement disposes the old instance",
    file: "src/v2-bridge.js",
    from: "      if (disposePrevious) await disposePrevious()",
    to: "      void disposePrevious",
    test: "test/v2-bridge.test.js",
  },
  {
    name: "guard timestamps work on signed 32-bit filesystems",
    file: "src/persistence-lease.js",
    from: "const LEGACY_GUARD_MTIME_MS = Date.UTC(2038, 0, 1)",
    to: "const LEGACY_GUARD_MTIME_MS = Date.UTC(2100, 0, 1)",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "expired compatibility guards fail closed",
    file: "src/persistence-lease.js",
    from: "info.mtimeMs > now + LEGACY_GUARD_MIN_FUTURE_MS",
    to: "true",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "ENOSYS hard links enter the capability failure path",
    file: "src/persistence-lease.js",
    from: '["EPERM", "EOPNOTSUPP", "ENOTSUP", "EXDEV", "ENOSYS"]',
    to: '["EPERM", "EOPNOTSUPP", "ENOTSUP", "EXDEV"]',
    test: "test/persistence-lease.test.js",
  },
  {
    name: "lease capability failures keep ordinary host hooks usable",
    file: "src/goal-plugin.js",
    from: "      return enterPassiveSession(sessionID, error)\n    })",
    to: "      if (isPersistenceLeaseUnavailableError(error)) throw error\n      return enterPassiveSession(sessionID, error)\n    })",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "built-in verifier inherits the configured SDK shape",
    file: "src/goal-plugin.js",
    from: 'sdkShape: pluginOptions.sdkShape === "flat" ? "flat" : "legacy",',
    to: 'sdkShape: "legacy",',
    test: "test/auditor-sdk-shape.test.js",
  },
  {
    name: "canonical goal_set preserves structured validation failures",
    file: "src/goal-plugin.js",
    from: "return handlers.setGoalResult(sessionID, args)",
    to: "return goalToolSuccess(await handlers.setGoal(sessionID, args))",
    test: "test/tool-validation.test.js",
  },
  {
    name: "passed completion checks cannot carry failed exit codes",
    file: "src/completion-claim.js",
    from: 'result === "passed" && exitCode !== undefined && exitCode !== 0',
    to: "false",
    test: "test/completion-claim.test.js",
  },
  {
    name: "structured completion evidence fits its downstream budget",
    file: "src/completion-claim.js",
    from: "evidence.length > MAX_COMPLETION_EVIDENCE_LENGTH",
    to: "false",
    test: "test/completion-claim.test.js",
  },
  {
    name: "all work commands record routed Plan activation",
    file: "src/goal-plugin.js",
    from: "    turn.startedGoal = { goalId: goal.goalId, runId: goal.runId }",
    to: "    void 0",
    test: "test/plan-activation.test.js",
  },
  {
    name: "agent tool creation holds in Plan mode",
    file: "src/goal-plugin.js",
    from: /^ {4}const heldLabel = await holdRestrictedActivation\(sessionID, goal\)$/m,
    to: "    const heldLabel = \"\"",
    test: "test/plan-activation.test.js",
  },
  {
    name: "tool objective edits invalidate pending completion audits",
    file: "src/goal-plugin.js",
    from: /goal.condition = args.objective.trim\(\)([\s\S]*?)goal.runId = randomUUID\(\)/,
    to: "goal.condition = args.objective.trim()$1void 0",
    test: "test/audit-revisions.test.js",
  },
  {
    name: "command objective edits invalidate pending completion audits",
    file: "src/goal-plugin.js",
    from: "goal.condition = newObjective\n        goal.runId = randomUUID()",
    to: "goal.condition = newObjective",
    test: "test/audit-revisions.test.js",
  },
  {
    name: "tool auditors cannot mutate live goal state",
    file: "src/goal-plugin.js",
    from: "goal: structuredClone(goal), sessionID, latestText: evidence",
    to: "goal, sessionID, latestText: evidence",
    test: "test/audit-revisions.test.js",
  },
  {
    name: "marker auditors cannot mutate live goal state",
    file: "src/goal-plugin.js",
    from: "goal: structuredClone(activeGoalAfterMessages), sessionID, latestText",
    to: "goal: activeGoalAfterMessages, sessionID, latestText",
    test: "test/audit-revisions.test.js",
  },
  {
    name: "verifier default deny",
    file: "src/native-agent-config.js",
    from: '\"*\": \"deny\"',
    to: '\"*\": \"allow\"',
    test: "test/native-agent-config.test.js",
  },
  {
    name: "mutating SDK calls are never replayed",
    file: "src/opencode-session-api.js",
    // Anchored on the declaration, not its members: the replay-safe set grows
    // whenever a read-only operation is added, and a literal anchor detaches
    // every time it does. Adding a mutating operation must stay caught.
    from: /const REPLAY_SAFE_OPERATIONS = new Set\(\[[^\]]*\]\)/,
    to: (match) => match.replace(/\]\)$/, ', "prompt"])'),
    test: "test/opencode-session-api.test.js",
  },
  {
    name: "planning-only agents hold new goals unless explicitly opted out",
    file: "src/goal-plugin.js",
    from: "const allowGoalExecutionFromPlan = pluginOptions.allowGoalExecutionFromPlan === true",
    to: "const allowGoalExecutionFromPlan = true",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "a planning-only agent learned from the routed command turn still holds the new goal",
    file: "src/goal-plugin.js",
    from: "if (commandTurn.startedGoal && commandTurn.attachmentError !== true) {",
    to: "if (false) {",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "completion evidence must be adjacent",
    file: "src/goal-plugin.js",
    from: "const previous = markerIndex - 1",
    to: "const previous = markerIndex - 2",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "terminal completion requires durable storage",
    file: "src/goal-plugin.js",
    from: 'const durable = await persistFinal(sessionID, "completion", ledgerDurable)\n        if (durable === false) {',
    to: 'const durable = await persistFinal(sessionID, "completion", ledgerDurable)\n        if (false) {',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "terminal rollback detects same-session mutation without cross-session coupling",
    file: "src/goal-plugin.js",
    from: "if ((sessionMutationVersions.get(sessionID) || 0) !== snapshot?.mutationVersion) return false",
    to: "if (false) return false",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "token accounting resets only after compaction succeeds",
    file: "src/goal-plugin.js",
    from: 'event?.type === \"session.compacted\"',
    to: 'event?.type === \"session.compacting\"',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "command output mutates the host-retained parts array",
    file: "src/goal-plugin.js",
    from: "currentParts.splice(0, currentParts.length, ...nextParts)",
    to: "output.parts = nextParts",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "command results carry plugin provenance",
    file: "src/goal-plugin.js",
    from: '"opencode-goal-plugin": { kind: "command", id: commandID },',
    to: '"opencode-goal-plugin": { kind: "human", id: commandID },',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "command provenance requires a pending runtime correlation",
    file: "src/goal-plugin.js",
    from: "const commandTurn = consumePendingCommandTurn(sessionID, message)",
    to: 'const commandTurn = pluginMessageCorrelationID(message, "command") ? { id: pluginMessageCorrelationID(message, "command"), policy: "work" } : null',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "handled command errors default to a control boundary",
    file: "src/goal-plugin.js",
    from: 'commandTurn.policy = startsWork ? "work" : "control"',
    to: 'commandTurn.policy = "work"',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "control command results carry direct reporting instructions",
    file: "src/goal-plugin.js",
    from: "const routedText = startsWork ? escapeGoalText(text) : frameControlCommandText(text)",
    to: "const routedText = escapeGoalText(text)",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "control command data cannot break its reporting frame",
    file: "src/goal-plugin.js",
    from: "    escapeGoalText(text),\n    \"</goal_command_result>\",",
    to: "    String(text),\n    \"</goal_command_result>\",",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "resolved attachment companions require a retained input file",
    file: "src/goal-plugin.js",
    from: "turn?.preservedFileCount > 0",
    to: "true",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "retained attachments accept OpenCode's resolved companions",
    file: "src/goal-plugin.js",
    from: "turn?.preservedFileCount > 0",
    to: "false",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "each retained attachment yields at least one resolved companion",
    file: "src/goal-plugin.js",
    from: "companionParts.length >= turn.preservedFileCount",
    to: "companionParts.length >= 0",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "attachment failures become read-only control turns",
    file: "src/goal-plugin.js",
    from: 'resolvingCommandTurn.policy = "control"',
    to: 'resolvingCommandTurn.policy = "work"',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "attachment failures refresh expired command correlations",
    file: "src/goal-plugin.js",
    from: "resolvingCommandTurn.createdAt = Date.now()",
    to: "resolvingCommandTurn.createdAt = resolvingCommandTurn.createdAt",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "control turns block every tool call",
    file: "src/goal-plugin.js",
    from: 'if (currentRuntime().activeCommandTurns.get(sessionID)?.policy !== "control") return',
    to: 'if (currentRuntime().activeCommandTurns.get(sessionID)?.policy !== "control" || input?.tool === "read") return',
    test: "test/goal-plugin.test.js",
  },
  {
    name: "resolved command parts remain bound to one host message",
    file: "src/goal-plugin.js",
    from: "const partsBelongToResolvedMessage =\n    Boolean(resolvedMessageID) &&\n    resolvedSessionID === sessionID &&\n    messageParts.every(\n      (candidate) =>\n        candidate?.messageID === resolvedMessageID && candidate?.sessionID === sessionID,\n    )",
    to: "const partsBelongToResolvedMessage = true",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "resolved attachment companions cannot carry plugin metadata",
    file: "src/goal-plugin.js",
    from: '!part?.metadata?.["opencode-goal-plugin"] &&',
    to: "true &&",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "control responses are excluded from terminal analysis",
    file: "src/goal-plugin.js",
    from: "currentRuntime().suppressedCommandAssistants.get(latestAssistantID) === sessionID ||",
    to: "false ||",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "control responses do not advance progress timestamps",
    file: "src/goal-plugin.js",
    from: '    parentOwner?.policy === "control" &&\n',
    to: "    false &&\n",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "command boundaries match their assistant parent",
    file: "src/goal-plugin.js",
    from: "messageParentID(commandAssistant) !== activeCommandTurn.messageID",
    to: "false",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "only typed lease contention enters passive mode",
    file: "src/persistence-lease.js",
    from: "return error instanceof PersistenceLeaseContendedError",
    to: "return true",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "stored owner hostnames are validated separately from diagnostics",
    file: "src/persistence-lease.js",
    from: "    validStoredHostname(owner.hostname)",
    to: "    validDisplayHostname(owner.hostname)",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "Windows claim unlinks retry transient handle locks",
    file: "src/persistence-lease.js",
    from: "    await withTransientRetry(() => fs.unlink(claimPath), {\n      platform: process.platform,",
    to: "    await withTransientRetry(() => fs.unlink(claimPath), {\n      platform: \"linux\",",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "Windows claim reads retry pending-delete handles",
    file: "src/persistence-lease.js",
    from: "  const retry = (operation) => withTransientRetry(operation, { platform: process.platform,",
    to: "  const retry = (operation) => withTransientRetry(operation, { platform: \"linux\",",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "bounded owner records tolerate legal short reads",
    file: "src/persistence-lease.js",
    from: "  while (bytesReadTotal < buffer.length) {",
    to: "  for (let first = true; first; first = false) {",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "overlapping immutable lease claimants cannot both win",
    file: "src/persistence-lease.js",
    from: "      if (!observed.ownFound || observed.blocked) {",
    to: "      if (false) {",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "compatibility guard publication is atomic and no-replace",
    file: "src/persistence-lease.js",
    from: "      await linkGuard(temporaryPath, lockPath)",
    to: "      await fs.rename(temporaryPath, lockPath)",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "compatibility guards are complete before publication",
    file: "src/persistence-lease.js",
    from: "    await handle.utimes(guardDate, guardDate)",
    to: "    await Promise.resolve()",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "compatibility guards require the exact sentinel schema",
    file: "src/persistence-lease.js",
    from: '    Object.keys(owner).sort().join(",") ===\n      "createdAt,hostname,pid,protocol,sentinel,token" &&',
    to: "    true &&",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "vanished version-1 guards retry after publication contention",
    file: "src/persistence-lease.js",
    from: '      if (error?.code === "EEXIST") return null',
    to: "      if (false) return null",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "ownership is returned only while the compatibility guard exists",
    file: "src/persistence-lease.js",
    from: "      await ensureLegacyGuard(lockPath, { beforeGuardLink, afterGuardLink, linkGuard })\n      return createLease(",
    to: "      await Promise.resolve()\n      return createLease(",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "unsupported hard-link filesystems fail closed",
    file: "src/persistence-lease.js",
    from: "      if (hardLinkUnsupported(error)) throw persistenceLeaseHardLinkError()",
    to: "      if (false) throw persistenceLeaseHardLinkError()",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "unknown future claim filenames block conservatively",
    file: "src/persistence-lease.js",
    from: "      if (isClaimLikeName(entry.name)) {",
    to: "      if (false) {",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "future lease protocols block conservatively",
    file: "src/persistence-lease.js",
    from: "    if (record.owner.protocol !== LEASE_PROTOCOL_VERSION) {",
    to: "    if (false) {",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "lease release teardown is single-entry",
    file: "src/persistence-lease.js",
    from: "      if (released || releasing) return false",
    to: "      if (released) return false",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "disposed instances do not perform delayed legacy migration",
    file: "src/goal-plugin.js",
    from: "    try {\n      if (currentRuntime().disposed) return\n      if (await pathExists(persistenceOptions.migrationMarkerPath)) return",
    to: "    try {\n      if (false) return\n      if (await pathExists(persistenceOptions.migrationMarkerPath)) return",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "fresh migration markers require aggregate lease ownership",
    file: "src/goal-plugin.js",
    from: "  const freshMigrationLease = await acquireMigrationLease(\n    persistenceOptions.stateFilePath,\n    persistenceOptions.migrationMarkerPath,\n  )",
    to: "  const freshMigrationLease = { release: async () => false }",
    test: "test/session-concurrency.test.js",
  },
  {
    name: "fresh migration marker leases are released",
    file: "src/goal-plugin.js",
    from: "    await freshMigrationLease.release()",
    to: "    await Promise.resolve()",
    test: "test/session-concurrency.test.js",
  },
  {
    name: "disposed command continuations cannot mutate state",
    file: "src/goal-plugin.js",
    from: "      const loadResult = await ensureSessionLoaded(sessionID, {\n        retryPassive: true,\n        freshCommandBoundary: true,\n      })\n      if (currentRuntime().disposed || loadResult.kind === \"disposed\") return\n      const commandTurn = registerPendingCommandTurn(sessionID, output)",
    to: "      const loadResult = await ensureSessionLoaded(sessionID, {\n        retryPassive: true,\n        freshCommandBoundary: true,\n      })\n      if (loadResult.kind === \"disposed\") return\n      const commandTurn = registerPendingCommandTurn(sessionID, output)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "disposed tool continuations cannot invoke handlers",
    file: "src/goal-plugin.js",
    from: '  if (disposed || loadResult?.kind === "disposed") {',
    to: '  if (loadResult?.kind === "disposed") {',
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "a storage failure disables goals, not the whole chat",
    file: "src/goal-plugin.js",
    from: "      return enterPassiveSession(sessionID, error)\n    })",
    to: "      if (!isPersistenceLeaseContendedError(error) && !isPersistenceLeaseUnavailableError(error)) throw error\n      return enterPassiveSession(sessionID, error)\n    })",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "a goal cannot start while its storage has failed",
    file: "src/goal-plugin.js",
    from: "      return enterPassiveSession(sessionID, error)\n    })",
    to: "      return isPersistenceLeaseContendedError(error) || isPersistenceLeaseUnavailableError(error)\n        ? enterPassiveSession(sessionID, error)\n        : ACTIVE_PERSISTENCE_DISABLED\n    })",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "overlapping hooks await one complete session load",
    file: "src/goal-plugin.js",
    from: "    const existingLoad = runtime.sessionLoadPromises.get(sessionID)\n    if (existingLoad) return existingLoad\n    if (runtime.sessionPersistence.has(sessionID)) return ACTIVE_PERSISTENCE_OWNED",
    to: "    if (runtime.sessionPersistence.has(sessionID)) return ACTIVE_PERSISTENCE_OWNED\n    const existingLoad = runtime.sessionLoadPromises.get(sessionID)\n    if (existingLoad) return existingLoad",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "passive load results cannot masquerade as active",
    file: "src/goal-plugin.js",
    from: "  const passiveLoadResult = (entry) => ({\n    kind: \"passive\",\n    code: entry.code,",
    to: "  const passiveLoadResult = (entry) => ({\n    kind: \"active\",\n    code: entry.code,",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "legacy lease recovery reason reaches passive controls",
    file: "src/goal-plugin.js",
    from: "    reason: entry.reason,",
    to: '    reason: "owned_elsewhere",',
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "host logging never retains a persistence lease",
    file: "src/goal-plugin.js",
    from: "    void Promise.resolve(call()).catch(onFailure)",
    to: "    return Promise.resolve(call()).catch(onFailure)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "disposed idle lookups cannot repopulate command state",
    file: "src/goal-plugin.js",
    from: "    if (runtime.disposed) return { ready: false, messages: null }\n    const commandMessages = Array.isArray(commandHostMessages)\n      ? commandHostMessages.slice(-messageLimit)\n      : []\n    if (runtime.activeCommandTurns.get(sessionID) !== activeCommandTurn) {",
    to: "    if (false) return { ready: false, messages: null }\n    const commandMessages = Array.isArray(commandHostMessages)\n      ? commandHostMessages.slice(-messageLimit)\n      : []\n    if (false) {",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "a delayed idle lookup cannot retire a newer command guard",
    file: "src/goal-plugin.js",
    from: "    if (runtime.activeCommandTurns.get(sessionID) !== activeCommandTurn) {",
    to: "    if (false) {",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive command guards survive stale idle events",
    file: "src/goal-plugin.js",
    from: "          await retireCompletedCommandTurnOnIdle(\n            eventSessionID,\n            defaultGoalOptions.maxRecentMessages,\n          )",
    to: "          currentRuntime().activeCommandTurns.delete(eventSessionID)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "takeover preserves the observed execution context",
    file: "src/goal-plugin.js",
    from: "  if (!preserveExecutionContext) runtime.sessionExecutionContexts.delete(sessionID)",
    to: "  runtime.sessionExecutionContexts.delete(sessionID)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "partial tool context preserves model and variant",
    file: "src/goal-plugin.js",
    from: "  const merged = {\n    ...previous,\n    ...observed,",
    to: "  const merged = {\n    ...observed,",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "authoritative host context clears stale variants",
    file: "src/goal-plugin.js",
    from: "      rememberSessionExecutionContext(sessionID, input, { replace: true })",
    to: "      rememberSessionExecutionContext(sessionID, input)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "canonical tools contribute their execution context",
    file: "src/goal-plugin.js",
    from: "      executionContext: ctx,\n    })\n    const unavailable = inactiveGoalToolResult(\n      loadResult,\n      commandName,\n      isDisposed(),\n      commandRegistered,\n    )\n    if (unavailable) return serializeGoalToolResult",
    to: "      executionContext: undefined,\n    })\n    const unavailable = inactiveGoalToolResult(\n      loadResult,\n      commandName,\n      isDisposed(),\n      commandRegistered,\n    )\n    if (unavailable) return serializeGoalToolResult",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "tool-only mode receives an actionable contention hint",
    file: "src/goal-plugin.js",
    from: "  const retryTarget = commandRegistered\n    ?",
    to: "  const retryTarget = true\n    ?",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive state remains isolated to its session",
    file: "src/goal-plugin.js",
    from: "    const passive = runtime.passiveSessions.get(sessionID)\n    pruneExpiredPendingCommandTurns(sessionID)\n    const commandTurnInFlight =",
    to: "    const passive = runtime.passiveSessions.values().next().value\n    pruneExpiredPendingCommandTurns(sessionID)\n    const commandTurnInFlight =",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "expired pending passive command guards do not block takeover forever",
    file: "src/goal-plugin.js",
    from: "    pruneExpiredPendingCommandTurns(sessionID)\n    const commandTurnInFlight =",
    to: "    if (false) pruneExpiredPendingCommandTurns(sessionID)\n    const commandTurnInFlight =",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "only a fresh command may retry past an accepted passive command guard",
    file: "src/goal-plugin.js",
    from: "        freshCommandBoundary: true,",
    to: "        freshCommandBoundary: false,",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive session tombstones are retained until explicit takeover",
    file: "src/goal-plugin.js",
    from: "    runtime.passiveSessions.set(sessionID, entry)\n    if (!previous?.warned) {",
    to: "    runtime.passiveSessions.set(sessionID, entry)\n    while (runtime.passiveSessions.size > 1000) runtime.passiveSessions.delete(runtime.passiveSessions.keys().next().value)\n    if (!previous?.warned) {",
    test: "test/passive-retention.test.js",
  },
  {
    name: "ambient hooks never acquire a formerly contended session",
    file: "src/goal-plugin.js",
    from: "      (!retryPassive || commandTurnInFlight || Date.now() < passive.retryAt)",
    to: "      (false || commandTurnInFlight || Date.now() < passive.retryAt)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "an active passive-command turn prevents lease takeover",
    file: "src/goal-plugin.js",
    from: "      (!retryPassive || commandTurnInFlight || Date.now() < passive.retryAt)",
    to: "      (!retryPassive || Date.now() < passive.retryAt)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive slash commands cannot mutate goal state",
    file: "src/goal-plugin.js",
    from: '      if (loadResult.kind === "passive") {',
    to: "      if (false) {",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive command replies retain their denial provenance",
    file: "src/goal-plugin.js",
    from: "        commandTurn.passive = true",
    to: "        commandTurn.passive = false",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive legacy goal tools cannot invoke handlers",
    file: "src/goal-plugin.js",
    from: "    if (unavailable) return unavailable.message",
    to: "    if (false) return unavailable.message",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "passive canonical goal tools return the ownership error",
    file: "src/goal-plugin.js",
    from: "    if (unavailable) return serializeGoalToolResult(operation, unavailable)",
    to: "    if (false) return serializeGoalToolResult(operation, unavailable)",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "takeover preserves passive command security tombstones",
    file: "src/goal-plugin.js",
    from: "  if (!preserveCommandSecurity) {",
    to: "  if (true) {",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "late passive command replies stay excluded after takeover",
    file: "src/goal-plugin.js",
    from: "        if (controlCommandAssistant) {",
    to: "        if (false) {",
    test: "test/host-lifecycle.test.js",
  },
  {
    name: "goal tools register without an external helper",
    file: "src/goal-plugin.js",
    from: "    hooks.tool = buildAgentTools(\n      bundledToolHelper,\n      agentToolHandlers,\n      ensureSessionLoaded,\n      commandName,\n      () => runtime.disposed,\n      registerCommand,\n    )",
    to: "hooks.tool = {}",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "replaced goals stay terminal during ledger recovery",
    file: "src/goal-plugin.js",
    from: /(const LEDGER_TERMINAL_TYPES = new Set\(\[[^\]]*), "replaced"/,
    to: "$1",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "the turn limit stops a goal",
    file: "src/goal-plugin.js",
    from: "if (goal.turnCount >= goal.options.maxTurns) return",
    to: "if (false) return",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "the context token limit stops a goal",
    file: "src/goal-plugin.js",
    from: "if (goal.totalTokens >= goal.options.maxTokens) return",
    to: "if (false) return",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "the cost limit stops a goal",
    file: "src/goal-plugin.js",
    from: "if (costCap && costCap.reached) return",
    to: "if (false) return",
    test: "test/goal-plugin.test.js",
  },
  {
    name: "cost adds up across messages",
    file: "src/goal-plugin.js",
    from: "next.cost += Math.max(0, current.cost - previous.cost)",
    to: "next.cost = Math.max(next.cost, current.cost)",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "paused time does not count against the time limit",
    file: "src/goal-plugin.js",
    from: "goal.startedAt += Math.max(0, timestamp - goal.pausedAt)",
    to: "void 0",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "every pause stops the clock",
    file: "src/goal-plugin.js",
    from: "  if (!goal.pausedAt) goal.pausedAt = timestamp",
    to: "  void 0",
    test: "test/goal-clock.test.js",
  },
  {
    name: "a limit stop is saved before its handoff prompt",
    file: "src/goal-plugin.js",
    from: "            pushHistory(claimedGoal, \"limit\", `${limitReason}; requested a final handoff.`)\n            await persist(sessionID)",
    to: "            pushHistory(claimedGoal, \"limit\", `${limitReason}; requested a final handoff.`)",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "the budget wrap-up is saved before its prompt",
    file: "src/goal-plugin.js",
    from: "\"Budget threshold reached; sending final handoff prompt.\")\n          await persist(sessionID)",
    to: "\"Budget threshold reached; sending final handoff prompt.\")",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "tool use is judged by the whole turn",
    file: "src/goal-plugin.js",
    from: "const turnUsedTool = turnHasToolCall(messages)",
    to: "const turnUsedTool = messageHasToolCall(latestAssistant)",
    test: "test/turn-shape.test.js",
  },
  {
    name: "a talk-only turn is not credited with an earlier turn's tools",
    file: "src/goal-plugin.js",
    from: "    if (role === \"user\") return false\n    if (role === \"assistant\" && !isCompaction",
    to: "    if (role === \"assistant\" && !isCompaction",
    test: "test/turn-shape.test.js",
  },
  {
    name: "the system prompt array is edited in place",
    file: "src/goal-plugin.js",
    from: "if (Array.isArray(output.system)) output.system.splice(0, output.system.length, ...systemBlocks)",
    to: "if (Array.isArray(output.system)) output.system = systemBlocks",
    test: "test/system-prompt.test.js",
  },
  {
    name: "a turn that arrives during the continuation delay is read",
    file: "src/goal-plugin.js",
    from: "    if (\n      refreshed.latestAssistantID !== baseline.latestAssistantID ||\n      refreshed.latestRelevantMessageID !== baseline.latestRelevantMessageID\n    ) {",
    to: "    if (false) {",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "a continuation needs a saved claim",
    file: "src/goal-plugin.js",
    from: "if (!claimPersisted && persistenceOptions.persistState) {",
    to: "if (false) {",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "a thinking-only turn is not a stall",
    file: "src/goal-plugin.js",
    from: "          !latestHasThinkingTokens &&\n",
    to: "          true &&\n",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "agent tools cannot open a new budget",
    file: "src/goal-plugin.js",
    from: "        continueGoalWithinBudget(goal)",
    to: "        resetGoalBudget(goal)",
    test: "test/agent-limits.test.js",
  },
  {
    name: "agent tools cannot resume an exhausted goal",
    file: "src/goal-plugin.js",
    from: "    if (exhausted) {\n      return goalToolFailure(",
    to: "    if (false) {\n      return goalToolFailure(",
    test: "test/agent-limits.test.js",
  },
  {
    name: "agent tools cannot resume a goal the user stopped",
    file: "src/goal-plugin.js",
    from: "    if (goal.heldByUser) {\n      return goalToolFailure(",
    to: "    if (false) {\n      return goalToolFailure(",
    test: "test/agent-limits.test.js",
  },
  {
    name: "agent tools cannot set limits above the configured ones",
    file: "src/goal-plugin.js",
    from: "limits[field] = Math.min(args[field], ceiling)",
    to: "limits[field] = args[field]",
    test: "test/agent-limits.test.js",
  },
  {
    name: "a paused goal cannot be reported complete",
    file: "src/goal-plugin.js",
    from: "  return goal && (!goal.stopped || goal.handoffPending) ? goal : null",
    to: "  return goal || null",
    test: "test/stopped-goal-reports.test.js",
  },
  {
    name: "a report made in the handoff turn counts",
    file: "src/goal-plugin.js",
    from: "  return goal && (!goal.stopped || goal.handoffPending) ? goal : null",
    to: "  return goal && !goal.stopped ? goal : null",
    test: "test/stopped-goal-reports.test.js",
  },
  {
    name: "update_goal needs evidence",
    file: "src/goal-plugin.js",
    from: "if (!evidence) return \"Completion evidence is required before a goal can be archived.\"",
    to: "if (false) return \"\"",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "a crashing verifier rejects a tool completion",
    file: "src/goal-plugin.js",
    from: "          } catch (error) {\n            verdict = { approved: false, reason: \"auditor error\" }",
    to: "          } catch (error) {\n            verdict = { approved: true, reason: \"auditor error\" }",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "a verdict with two answers is a rejection",
    file: "src/goal-plugin.js",
    from: "if (markers.length !== 1) {",
    to: "if (markers.length < 1) {",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "only a true verdict approves a marker completion",
    file: "src/goal-plugin.js",
    from: "              if (!verdict || verdict.approved !== true) {\n                const reason",
    to: "              if (!verdict || !verdict.approved) {\n                const reason",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "only a true verdict approves a tool completion",
    file: "src/goal-plugin.js",
    from: "          if (!verdict || verdict.approved !== true) {\n            const reason",
    to: "          if (!verdict || !verdict.approved) {\n            const reason",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "control words are recognized in any case",
    file: "src/goal-plugin.js",
    from: "args.match(/^[a-z]+/i)?.[0].toLowerCase() || \"\"",
    to: "args.match(/^[a-z]+/)?.[0] || \"\"",
    test: "test/command-words.test.js",
  },
  {
    name: "flags on a sequence are refused",
    file: "src/goal-plugin.js",
    from: "const sequenceFlags = goalFlagsIn(rest)",
    to: "const sequenceFlags = []",
    test: "test/command-words.test.js",
  },
  {
    name: "a claim from another host blocks",
    file: "src/persistence-lease.js",
    from: "if (owner.hostname !== localHostname) return true",
    to: "if (owner.hostname !== localHostname) return false",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "an owner that cannot be probed counts as alive",
    file: "src/persistence-lease.js",
    from: "    if (error?.code === \"ESRCH\") return false\n    return true",
    to: "    return false",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "a dead owner with this process's pid is reclaimed",
    file: "src/persistence-lease.js",
    from: "  if (claimPredatesThisProcess(owner)) return false\n",
    to: "",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "a claim this process issued is never judged stale",
    file: "src/persistence-lease.js",
    from: "    !issuedTokens().has(owner.token) &&\n",
    to: "",
    test: "test/persistence-lease.test.js",
  },
  {
    name: "dispose waits for queued saves",
    file: "src/goal-plugin.js",
    from: "    for (const persistence of runtime.sessionPersistence.values()) {\n      await persistence.persistChain.catch(() => false)\n",
    to: "    for (const persistence of runtime.sessionPersistence.values()) {\n",
    test: "test/safety-gaps.test.js",
  },
  {
    name: "paused chat is not charged to the goal",
    file: "src/goal-plugin.js",
    from: "if (goal.stopped && runtime.unchargedTurns.has(message.parentID)) {",
    to: "if (false) {",
    test: "test/agent-limits.test.js",
  },
  {
    name: "a request timeout is not the user stopping the goal",
    file: "src/goal-plugin.js",
    from: "    byUser: name === \"MessageAbortedError\",",
    to: "    byUser: aborted,",
    test: "test/agent-limits.test.js",
  },
  {
    name: "a host shutdown is not the user stopping the goal",
    file: "src/v2-bridge.js",
    from: "const byHost = Boolean(data.reason) && data.reason !== \"user\"",
    to: "const byHost = false",
    test: "test/agent-limits.test.js",
  },
  {
    name: "the 80% context threshold binds agent resumes",
    file: "src/goal-plugin.js",
    from: "  return goal.totalTokens >= wrapupAt ?",
    to: "  return false ?",
    test: "test/agent-limits.test.js",
  },
  {
    name: "a promoted goal is no longer held",
    file: "src/goal-plugin.js",
    from: "  next.heldByUser = false\n",
    to: "",
    test: "test/agent-limits.test.js",
  },
  {
    name: "title and compaction prompts stay free of the goal",
    file: "src/goal-plugin.js",
    from: "if (HELPER_PROMPT.test(String(systemBlocks[0] || \"\"))) return",
    to: "",
    test: "test/system-prompt.test.js",
  },
  {
    name: "/goal resume wins over a handoff report under review",
    file: "src/goal-plugin.js",
    from: "const judgingHandoff = handoffsUnderReview.has(goal)",
    to: "const judgingHandoff = false",
    test: "test/stopped-goal-reports.test.js",
  },
  {
    name: "/goal pause ends the handoff turn",
    file: "src/goal-plugin.js",
    from: "        goal.heldByUser = true\n        goal.handoffPending = false\n        if (alreadyPaused) {",
    to: "        goal.heldByUser = true\n        if (alreadyPaused) {",
    test: "test/stopped-goal-reports.test.js",
  },
  {
    name: "an agent cannot hide spending by pausing",
    file: "src/goal-plugin.js",
    from: "if (goal.stopped && runtime.unchargedTurns.has(message.parentID)) {",
    to: "if (goal.stopped) {",
    test: "test/agent-limits.test.js",
  },
  {
    name: "a command takes over from a waiting idle handler",
    file: "src/goal-plugin.js",
    from: "    currentRuntime().continuationControllers.get(sessionID)?.abort()\n    activeContinues.delete(sessionID)\n  }\n",
    to: "  }\n",
    test: "test/stopped-goal-reports.test.js",
  },
  {
    name: "a refused continuation prompt is retried",
    file: "src/goal-plugin.js",
    from: "if (refusedGoal) retryContinuation(sessionID, refusedGoal)",
    to: "",
    test: "test/host-loop.test.js",
  },
  {
    name: "a continuation prompt that throws is retried",
    file: "src/goal-plugin.js",
    from: "if (activeGoal(sessionID, goalID, runID)) retryContinuation(sessionID, activeGoalAfterError)",
    to: "",
    test: "test/host-loop.test.js",
  },
  {
    name: "a scheduled retry waits while another turn is running",
    file: "src/goal-plugin.js",
    from: "      if (runtime.sessionStatuses.get(sessionID) !== \"idle\") return\n      void hooks\n",
    to: "      void hooks\n",
    test: "test/contract-gaps.test.js",
  },
  {
    name: "a transcript that cannot be read after a command is read again",
    file: "src/goal-plugin.js",
    from: "          retryContinuation(sessionID, waitingGoal)\n",
    to: "",
    test: "test/host-loop.test.js",
  },
  {
    name: "a compaction message is not a human message",
    file: "src/goal-plugin.js",
    from: "(part) => part?.type === \"compaction\" || (",
    to: "(part) => (",
    test: "test/host-loop.test.js",
  },
  {
    name: "an unrecovered context overflow pauses the goal",
    file: "src/goal-plugin.js",
    from: "else if (isIdleEvent(event) && openOverflows.delete(eventSessionID)) {",
    to: "else if (false) {",
    test: "test/host-loop.test.js",
  },
  {
    name: "Esc during a provider retry is the user stopping the goal",
    file: "src/goal-plugin.js",
    from: "if (status === \"idle\" && previous === \"retry\") {",
    to: "if (false) {",
    test: "test/host-loop.test.js",
  },
  {
    name: "an idle during the cooldown is not lost",
    file: "src/goal-plugin.js",
    from: "const missedIdle = missedIdles.get(sessionID) === continueToken",
    to: "const missedIdle = false",
    test: "test/host-loop.test.js",
  },
  {
    name: "/goal help changes nothing",
    file: "src/goal-plugin.js",
    from: "if (/^(?:help|--help|-h)$/i.test(args)) {",
    to: "if (false) {",
    test: "test/typed-input.test.js",
  },
  {
    name: "a phone dash before a flag name is read as a flag",
    file: "src/goal-plugin.js",
    from: "value: match[1] ?? restoreTypedDashes(match[0], args.slice(match.index + match[0].length)),",
    to: "value: match[1] ?? match[0],",
    test: "test/typed-input.test.js",
  },
  {
    name: "a newline after a command word still ends the word",
    file: "src/goal-plugin.js",
    from: "|| /\\s/.test(args[word.length]))",
    to: "|| args[word.length] === \" \")",
    test: "test/typed-input.test.js",
  },
  {
    name: "a sequence is not split inside quotes",
    file: "src/goal-plugin.js",
    from: "const objectives = splitObjectives(rest)",
    to: "const objectives = rest.split(/[\\n;]/).map((part) => unquoteWhole(part.trim())).filter(Boolean)",
    test: "test/typed-input.test.js",
  },
  {
    name: "an oddly written completionAudit does not turn the verifier off",
    file: "src/boolean-options.js",
    from: "value: name === \"completionAudit\" ? Boolean(given) : BOOLEAN_PLUGIN_OPTIONS[name]",
    to: "value: BOOLEAN_PLUGIN_OPTIONS[name]",
    test: "test/contract-gaps.test.js",
  },
  {
    name: "a goal promoted during recovery waits for the user",
    file: "src/goal-plugin.js",
    from: "      next.stopped = true\n      pauseGoalClock(next)\n",
    to: "      pauseGoalClock(next)\n",
    test: "test/recovery.test.js",
  },
  {
    name: "an unreadable state file is not treated as corrupt",
    file: "src/goal-plugin.js",
    from: "    // session go passive until it can be read.\n    throw error\n",
    to: "    return { status: \"corrupt\" }\n",
    test: "test/recovery.test.js",
  },
  {
    name: "a deleted lease stops the process from driving the goal",
    file: "src/goal-plugin.js",
    from: "if (persistence && !(await persistence.lease.isHeld().catch(() => true))) {",
    to: "if (false) {",
    test: "test/recovery.test.js",
  },
  {
    name: "one malformed goal is rebuilt from the ledger",
    file: "src/goal-plugin.js",
    from: "const partial = (await applyParsedStateFile(state.raw, client, sessionID)) === \"partial\"",
    to: "const partial = (await applyParsedStateFile(state.raw, client, sessionID)) === \"invalid\"",
    test: "test/recovery.test.js",
  },
  {
    name: "a new default goals folder is ignored by git",
    file: "src/goal-plugin.js",
    from: "await fs.writeFile(join(directory, \".gitignore\"), \"*\\n\", { flag: \"wx\" })",
    to: "",
    test: "test/recovery.test.js",
  },
  {
    name: "a stop reaches a session whose idle handler is still busy",
    file: "src/v2-bridge.js",
    from: "if (!drivesGoal) await run",
    to: "await run",
    test: "test/v2-host-order.test.js",
  },
  {
    name: "a busy session does not hold up another session's events",
    file: "src/v2-bridge.js",
    from: "const key = event.properties?.sessionID || \"\"",
    to: "const key = \"\"",
    test: "test/v2-host-order.test.js",
  },
  {
    name: "a compacted turn keeps the prompt it answers",
    file: "src/v2-bridge.js",
    from: "lastUserMessageID || knownParents?.get(message?.id) || \"\"",
    to: "lastUserMessageID",
    test: "test/v2-host-order.test.js",
  },
  {
    name: "a failed child wakes the goal that waits for it",
    file: "src/v2-bridge.js",
    from: "  \"session.execution.failed\",\n  \"session.execution.interrupted\",\n  \"session.deleted\",\n])",
    to: "  \"session.execution.interrupted\",\n  \"session.deleted\",\n])",
    test: "test/v2-host-order.test.js",
  },
  {
    name: "a goal pauses when its session moves to another folder",
    file: "src/v2-bridge.js",
    from: "if (movedAway) enqueueEvent(movedAway)",
    to: "",
    test: "test/v2-host-order.test.js",
  },
  {
    name: "a subagent session cannot start a goal",
    file: "src/goal-plugin.js",
    from: "    return session.parentID\n",
    to: "    return false\n",
    test: "test/unattended-safety.test.js",
  },
  {
    name: "the third rejected completion in a row stops agent retries",
    file: "src/goal-plugin.js",
    from: "const MAX_AUDIT_REJECTIONS = 3",
    to: "const MAX_AUDIT_REJECTIONS = 4",
    test: "test/unattended-safety.test.js",
  },
  {
    name: "a rejected completion marker counts as a rejection",
    file: "src/goal-plugin.js",
    from: "auditedGoal.auditRejections += 1",
    to: "",
    test: "test/unattended-safety.test.js",
  },
  {
    name: "the rejection count survives a restart",
    file: "src/goal-plugin.js",
    from: "auditRejections: toNonNegativeInteger(rawGoal.auditRejections),",
    to: "auditRejections: 0,",
    test: "test/unattended-safety.test.js",
  },
  {
    name: "the verifier is shown the objective the agent replaced",
    file: "src/goal-plugin.js",
    from: "goal.originalObjective ||= goal.condition",
    to: "",
    test: "test/unattended-safety.test.js",
  },
]

try {
  await mkdir(join(root, "node_modules"), { recursive: true })
  await Promise.all([
    cp(join(repository, "src"), join(root, "src"), { recursive: true }),
    cp(join(repository, "test"), join(root, "test"), { recursive: true }),
    cp(join(repository, "node_modules", "zod"), join(root, "node_modules", "zod"), {
      recursive: true,
    }),
    writeFile(join(root, "package.json"), JSON.stringify({ private: true, type: "module" })),
  ])

  const baselineTests = [...new Set(mutants.map(({ test }) => test))]
  for (const testFile of baselineTests) {
    const result = spawnSync(process.execPath, ["--test", testFile], { cwd: root, encoding: "utf8" })
    assert.equal(result.status, 0, `mutation baseline failed for ${testFile}\n${result.stdout}\n${result.stderr}`)
  }

  for (const mutant of mutants) {
    const path = join(root, mutant.file)
    const original = await readFile(path, "utf8")
    const { occurrences, mutate } = locateMutation(mutant, original)
    assert.equal(occurrences, 1, staleAnchorMessage(mutant, occurrences))
    const mutated = mutate()
    assert.notEqual(
      mutated,
      original,
      `${mutant.name}: anchor matched ${mutant.file} but the replacement left the source\n` +
        `unchanged, so nothing was actually mutated and the test below would pass for the\n` +
        `wrong reason. Check the 'to' replacement in scripts/mutation-contract.mjs.`,
    )
    await writeFile(path, mutated)

    // Every test fails when the source does not parse, so a mutant with a
    // syntax error would look killed while testing nothing.
    const syntax = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" })
    assert.equal(syntax.status, 0, `${mutant.name}: the mutant is not valid JavaScript\n${syntax.stderr}`)

    const result = spawnSync(process.execPath, ["--test", mutant.test], {
      cwd: root,
      encoding: "utf8",
      timeout: MUTANT_TIMEOUT_MS,
    })
    assert.notEqual(result.status, 0, `${mutant.name}: test suite survived the mutant`)
    await writeFile(path, original)
    console.log(`killed mutant: ${mutant.name}`)
  }

  console.log(`mutation contract passed (${mutants.length}/${mutants.length} critical mutants killed)`)
} finally {
  await rm(root, { recursive: true, force: true })
}
