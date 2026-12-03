# InfoCard contributor guidance

This directory is the project root within the FastTrack monorepo. Read
`.github/copilot-instructions.md` for control conventions and `MIGRATION.md`
for integration details. Project paths are relative to this directory.

Run control commands from `InfoCardControl`; run release packaging from this
directory. Preserve the sample namespace, dependency locks, existing license,
and requirement to re-namespace for production.

Validate changes with the existing lint, production build, and Jest checks.
Do not deploy to Dataverse, connect to customer data, or publish releases
without explicit operator authorization.
