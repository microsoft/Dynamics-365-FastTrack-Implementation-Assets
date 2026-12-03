# PCF Workbench contributor guidance

This directory is the project root within the FastTrack monorepo. Read
`.github/copilot-instructions.md` for project conventions and `MIGRATION.md`
for repository integration details. Paths in those instructions are relative
to this directory, not the enclosing Git root.

Run harness commands from `harness`. Use the existing dependency locks.
Validate changes with `npm run typecheck` and `npm run test:run`; UI or shim
changes also require the relevant local Playwright acceptance checks.

Use mock data by default. Do not connect to Dataverse, write records, publish
packages, or deploy controls without explicit operator authorization.
