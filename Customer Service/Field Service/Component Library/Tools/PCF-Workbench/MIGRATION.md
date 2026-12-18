# Migration and provenance

This directory imports the tracked source snapshot of
[jaduplesms/PCF-Workbench](https://github.com/jaduplesms/PCF-Workbench) at commit
[`ccacc3f90d2d9b90dc4ed1b06d120ec24eab5904`](https://github.com/jaduplesms/PCF-Workbench/tree/ccacc3f90d2d9b90dc4ed1b06d120ec24eab5904).
The original Git history is not merged into this repository.
The original MIT license and copyright notices are retained in `LICENSE`.

## Checkout and working directory

From a clone of `microsoft/Dynamics-365-FastTrack-Implementation-Assets`:

```powershell
cd 'Customer Service\Field Service\Component Library\Tools\PCF-Workbench'
cd harness
npm ci
npm run typecheck
npm run test:run
```

For a sparse clone, include the project before changing directories:

```powershell
git sparse-checkout add 'Customer Service/Field Service/Component Library/Tools/PCF-Workbench'
```

Paths in the original README, BUILDING guide, scripts, and samples are relative
to this project, not the enclosing FastTrack repository. Original standalone
clone instructions still refer to the preserved source repository.

## Integration changes

- Added the FastTrack README banner, this provenance document, and scoped agent
  guidance. Samples, dependency locks, and package identity are unchanged.
- Hardened batch-report Markdown escaping for backslashes, pipes, and line
  breaks, with a focused regression test, following the destination CodeQL scan.
- Added an entry to the Field Service Component Library index.
- Added the root workflow `.github/workflows/field-service-pcf-workbench.yml`
  for path-filtered, read-only validation of the harness.
- The nested `.github` directory retains standalone repository configuration as
  reference material. Nested workflows, CODEOWNERS, Dependabot settings, and
  issue templates do not configure the enclosing GitHub repository.
- No npm publication, Dataverse connection, deployment, release, or credentials
  are enabled by this import. Local mock validation does not establish parity
  with every Power Apps host.

## Distribution and ownership

The original repository, issues, tags, releases, and npm package
`@pcfworkbench/cli` remain in place. This source import does not transfer npm
ownership, change published packages, or archive the original repository.
Package metadata and existing distribution links retain their original
destinations until maintainers agree a separate publishing and support handover.
