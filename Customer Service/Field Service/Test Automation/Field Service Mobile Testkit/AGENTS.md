# Field Service Mobile Testkit contributor guidance

This directory is the project root within the FastTrack monorepo. Read
`CLAUDE.md`, `.github/copilot-instructions.md`, and `MIGRATION.md` before
working here. All project-relative paths and npm commands refer to this folder.

Use the shared fixture and public framework API, rendered UI actions, focused
scenarios, and verified restoration. Keep configuration, credentials, and
evidence local.

Run `npm run release:check:no-device` for local validation. Do not run device
tests, connect to cloud resources, alter business data, or share captures
without explicit operator authorization. No-device checks are not device
acceptance.
