# Tests and authoring

Follow the [quickstart](../docs/quickstart.md) for the partner starter.
Use [the canonical handbook](../docs/manual/user-guide.md) for detailed
authoring, prerequisites, UI contracts, evidence and recovery.

## Select a focused scenario

```powershell
npm run test:partner
npx playwright test partner-starter.spec.mjs --list
npx playwright test <file>.spec.mjs --grep "<title>"
```

Replace placeholders and inspect the selected source before execution.
Do not run bare `npm test`: advanced scenarios can modify business records,
create data, change network conditions, or reset app state.
The starter uses an existing downloaded Booking and changes connectivity,
not business values. Connected tests require exclusive use of an approved
dedicated Android device signed into the intended non-production environment.

## Author through the framework

Import `test` and `expect` from `.\fixtures.mjs` and reusable APIs from
`..\src\lib\index.mjs`. Copy `partner-starter.spec.mjs` to a new file under
`tests` and adapt one action/assertion at a time.

- Use rendered controls and Booking-list rows for the action under test.
- Use read-only client/server observations as oracles, not substitutes for UI.
- After editing, declare the intended discard with
  `fsm.expectAndDiscardUnsavedChanges()` where applicable.
- Let shared prompt/dialog/UI-policy handlers manage interruptions.
- Restore connectivity in `finally`, inspect the result, and reacquire the page
  after online transitions. Never retain stale handlers across page replacement.
- Prove exact-record offline hydration before disconnecting.

Keep IDs and environment values in the private configuration described in
[customer configuration](../docs/customer-configuration.md).
Customer control adapters belong in the adapter SDK, not local copies of
built-in routers.

## Build tests with AI assistance

An approved coding assistant can help turn a written test case or a
plain-language business journey into a focused spec. Use the existing
[AI-assisted test-building chapter](../docs/user-manual.html#guide-agent-author)
and its [canonical Markdown source](../docs/manual/user-guide.md).
It includes prompts for both inputs, coverage planning, bounded drafting,
human review, no-device checks, and separately authorized device execution.
Use only non-sensitive descriptions and public source; keep private
configuration/evidence out of model context. Generated code is not a passing
test, and unsupported controls must be reported rather than bypassed.

## Evidence and checks

The fixture emits steps, screenshots/trace when available, normalized facts,
summary and insights into local run folders. Optional console capture uses
`test.use({ fsmConsoleCapture: true })`. Customer-owned Application Insights
queries are separate explicit operations, not automatic private-app listeners.
Review all capture content before sharing; output is not anonymized.
Cleanup errors are failures, not successful restoration.

```powershell
node tests\fixture-config.unit.mjs
npm run check:architecture
npm run check:test-boundaries
npm run release:check:no-device
```

Use the smallest relevant unit/check while developing. The full no-device
gate checks package syntax, units, architecture, test boundaries, documentation
freshness and spec discovery; it does not operate a device or prove app behavior.
New `*.unit.mjs`/`*.unit.py` files must be wired into `check:syntax` in
`package.json`. Add a focused connected spec only for behavior requiring real UI.
