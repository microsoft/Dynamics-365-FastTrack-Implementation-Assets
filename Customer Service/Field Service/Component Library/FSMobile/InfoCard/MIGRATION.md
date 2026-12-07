# Migration and provenance

This directory imports the tracked source snapshot of
[jaduplesms/pcf-infocard](https://github.com/jaduplesms/pcf-infocard) at commit
[`c7d8da79efef6ddaae30b6588eaeca4fffce2d58`](https://github.com/jaduplesms/pcf-infocard/tree/c7d8da79efef6ddaae30b6588eaeca4fffce2d58).
The original Git history is not merged into this repository.
The original MIT license and copyright notices are retained in `LICENSE`.

## Checkout and working directory

From a clone of `microsoft/Dynamics-365-FastTrack-Implementation-Assets`:

```powershell
cd 'Customer Service\Field Service\Component Library\FSMobile\InfoCard'
cd InfoCardControl
npm ci
npm run lint
npm run build -- --buildMode production
npm test -- --ci --runInBand
```

For a sparse clone, include the project before changing directories:

```powershell
git sparse-checkout add 'Customer Service/Field Service/Component Library/FSMobile/InfoCard'
```

Paths in the original README, scripts, sample forms, and solution project
references are relative to this project, not the enclosing FastTrack
repository. Run `scripts\Build-Release.ps1` from this project folder to build
and inspect the managed and unmanaged solution packages.

## Integration changes

- Added the FastTrack README banner, this provenance document, and scoped agent
  guidance. Control source, sample namespace, solution wrappers, and dependency
  locks are unchanged.
- Hardened configuration-tool process invocation by passing FetchXML and
  PowerShell script paths as literal arguments instead of shell command strings.
  Windows PAC resolution supports both `pac.exe` and the standard `pac.cmd`
  wrapper's native `pac.launcher.exe` without invoking the batch file. Added
  isolated mocked CLI regression tests; no live PAC operations are run.
- Added an entry to the Field Service Component Library index.
- Added the root workflow `.github/workflows/field-service-infocard.yml` for
  path-filtered build, test, and solution-package validation.
- The nested `.github` directory retains standalone configuration as reference
  material. Nested workflows, CODEOWNERS, Dependabot settings, and issue
  templates do not configure the enclosing repository.
- The standalone tag-triggered release workflow is not enabled at the FastTrack
  root. This import does not create releases or deploy to a Dataverse environment.

## Distribution and ownership

The original repository, history, issues, tags, and downloadable releases remain
in place. Existing release links are retained; this import does not relocate
assets or archive the original repository. Publishing and release ownership
require a separate maintainer decision.

The control remains a sample under `Sample.InfoCard` with publisher prefix
`smp`. Follow the README's re-namespacing guidance before production use.
Local validation is not mobile-device or offline acceptance.
