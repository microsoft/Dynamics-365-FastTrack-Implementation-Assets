# Contributor guidance

Use `README.md`, `tests\README.md`, and the canonical
`docs\manual\user-guide.md` as the shared human/agent contract.
See `.github\copilot-instructions.md` for repository conventions.

This is a customer-self-hosted Beta for the real Android Field Service Mobile
app. Use the shared Playwright fixture, public library APIs, rendered UI actions,
focused scenarios, and unconditional restoration.
Do not operate a device, query a cloud resource, change data, publish, or share
captures without the operator's authorization.

Keep private configuration and evidence local. Never replace placeholders with
customer/lab values in source or documentation. Distinguish an observed result
from a hypothesis; no-device checks are not device acceptance.
