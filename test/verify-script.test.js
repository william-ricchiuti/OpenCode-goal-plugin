// The verification script warns when OpenCode runs an older cached copy than the
// package being verified. OpenCode 1 and 2 lay that cache out differently.
import assert from "node:assert/strict"
import test from "node:test"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const script = fileURLToPath(new URL("../scripts/verify.mjs", import.meta.url))
const CURRENT = "9999.0.0"

async function verifyWith(installs) {
  const home = await mkdtemp(join(tmpdir(), "goal-verify-cache-"))
  try {
    for (const [path, version] of Object.entries(installs)) {
      const target = join(home, "opencode", ...path.split("/"), "node_modules", "opencode-goal-plugin")
      await mkdir(target, { recursive: true })
      await writeFile(join(target, "package.json"), JSON.stringify({ version }))
    }
    const { stdout } = await promisify(execFile)(process.execPath, [script], {
      env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: "", XDG_CACHE_HOME: home },
    })
    return stdout
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

test("an outdated unpinned copy is reported for both cache layouts", async () => {
  const [v1, v2] = await Promise.all([
    verifyWith({ "packages/opencode-goal-plugin@latest": "0.1.0" }),
    // The newest install is the one that runs, whatever older ones remain.
    verifyWith({ "npm/opencode-goal-plugin@latest/1700": "0.2.0", "npm/opencode-goal-plugin@latest/900": "0.1.0" }),
  ])
  assert.match(v1, /cached copy is 0\.1\.0 in .*packages/)
  assert.match(v2, /cached copy is 0\.2\.0 in .*npm/)
  assert.doesNotMatch(v2, /0\.1\.0/)
})

test("a current copy and a pinned older copy are not reported", async () => {
  const out = await verifyWith({
    "npm/opencode-goal-plugin@latest/900": "0.1.0",
    "npm/opencode-goal-plugin@latest/1700": CURRENT,
    "npm/opencode-goal-plugin@0.2.0/1700": "0.2.0",
    "packages/opencode-goal-plugin@0.2.0": "0.2.0",
  })
  assert.doesNotMatch(out, /cached copy is/)
  assert.match(out, /installed correctly/)
})
