# Migration and provenance

This directory imports the tracked source snapshot of the public
[jaduplesms/field-service-mobile-automated-testkit](https://github.com/jaduplesms/field-service-mobile-automated-testkit)
repository at commit
[`2fc600480f309d6bd3d464f6028bba2ef69ceafa`](https://github.com/jaduplesms/field-service-mobile-automated-testkit/tree/2fc600480f309d6bd3d464f6028bba2ef69ceafa).
The original Git history is not merged into this repository.
The original MIT license, authorship, and third-party notices are retained.

## Checkout and working directory

From a clone of `microsoft/Dynamics-365-FastTrack-Implementation-Assets`:

```powershell
cd 'Customer Service\Field Service\Test Automation\Field Service Mobile Testkit'
npm ci
npm run release:check:no-device
```

Use a Node version supported by `package.json` and Python 3.10 or later.
For a sparse clone, include the project before changing directories:

```powershell
git sparse-checkout add 'Customer Service/Field Service/Test Automation/Field Service Mobile Testkit'
```

All relative paths in the README, configuration guide, scripts, and tests are
relative to this project folder. Its nested `.gitignore` continues to exclude
local configuration, token caches, dependencies, and captured evidence.

## Integration changes

- Added the FastTrack README banner, this provenance document, and scoped agent
  guidance. Dependency locks and private package identity are unchanged.
- Hardened CodeQL-reported text parsers, Markdown cell escaping, and one-pass
  push-payload decoding. Added focused no-device regressions and refreshed the
  generated manual; these are explicit changes from the pinned source snapshot.
- Added an entry to the Field Service Test Automation index.
- Added the root workflow `.github/workflows/field-service-mobile-testkit.yml`
  for the existing no-device gate. It does not operate a device or query a
  Dataverse or telemetry resource.
- The nested `.github/copilot-instructions.md` is retained as project guidance;
  its paths refer to this project folder rather than the enclosing Git root.

## Distribution, privacy, and execution

The original public repository, history, issues, tags, and releases remain in
place. No private development repository, local worktree changes, customer
configuration, device captures, or credentials are included in this import.
This import does not archive the original repository or publish an npm package.

Dependency URLs retain the original lockfile's Microsoft-hosted feed. Review
the README's access requirements before installation; do not bypass network or
TLS restrictions if that feed is unavailable.

The no-device gate validates code, units, architecture, documentation freshness,
and test discovery. It does not establish acceptance on Field Service Mobile.
Device runs require separate operator authorization, a dedicated Android
device, and an appropriate non-production environment. Keep configuration and
evidence local, and review capture contents before sharing.
