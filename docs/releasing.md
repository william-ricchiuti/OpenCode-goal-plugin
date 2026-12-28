# Release process

Releases are deliberately verified before they are published. GitHub Actions does
not publish to npm automatically; the maintainer reviews and publishes the exact
artifact after all checks pass.

## Prepare

1. Start from a clean branch based on `main`.
2. Update the version in `package.json` and `package-lock.json` together, and
   every pinned `opencode-goal-plugin@X.Y.Z` in `README.md`, `docs/reference.md`,
   `docs/compatibility.md`, `index.d.ts`, `examples/opencode.json` and
   `examples/opencode.v2.json`. Also update the tarball name and the version in
   the introduction of `docs/reference.md`, and the version example in
   `.github/ISSUE_TEMPLATE/bug_report.md` (OpenCode does not
   reliably refresh an unpinned plugin, so the docs must show a pin; `git grep -n
   'opencode-goal-plugin@'` finds them all).
3. Move relevant entries from `Unreleased` into a dated changelog section.
4. Run `npm ci` followed by `npm run release:check`.
5. Inspect `npm pack --json` and the generated tarball before publishing.

`release:check` runs the unit and coverage suites, consumer type compilation,
critical mutation contract, behavior benchmark, source and installed-artifact
smoke tests, clean-install default tool registration, `npm audit`, and the
package-content check. It installs packages and queries npm, so it needs a network
connection.

## Publish

After the commit is reviewed and CI is green, create and push an annotated
`vX.Y.Z` tag at the same commit. The release workflow rejects a tag whose version
does not match `package.json`, reruns the complete release gate, and retains the
verified npm tarball as a workflow artifact.

Download that artifact, inspect it, and publish the tarball itself:

```sh
npm publish opencode-goal-plugin-X.Y.Z.tgz --access public
```

Confirm the registry digest and unpacked contents match the locally reviewed
artifact before drafting the GitHub release notes. Never rebuild or edit an
artifact after it has been published; prepare a new patch release instead.

## Trusted publishing (not planned)

The project is in maintenance mode and no automated publish is planned. If one were ever added: configure npm Trusted Publishing for this
repository and a narrowly scoped GitHub Actions workflow, keep `id-token: write`
only on the publish job, require the release environment, and publish with
provenance. Do not add a long-lived npm token to repository secrets.
