# Period Close Agent – hands-on lab

**Solution:** PeriodCloseAgentV2 1.2.1.0 · **Company:** USMF · **Period:** October 2026

## Start here

Two wizards, two jobs. Download them and open them in Edge or Chrome. Each saves your progress in
the browser and works offline.

1. **Install the agent –
   [`../Install/PeriodCloseAgent_Install_Wizard.html`](../Install/PeriodCloseAgent_Install_Wizard.html).**
   The Install Wizard sits in its own [`Install/`](../Install) folder because it is the core
   installation and is also used without the lab. Eight short
   steps: check the prerequisites, import the solution, turn on the flows, connect your SharePoint
   site, choose which tasks the agent runs and run a first test. Allow 45–60 minutes. The solution
   file is built in. Do this once per environment; a lab administrator can do it for all attendees.
2. **Run the hands-on lab –
   [`PeriodCloseAgent_HOL_Wizard.html`](PeriodCloseAgent_HOL_Wizard.html).** Assumes the agent is
   installed. It checks the installation, prepares the October 2026 sample data for USMF (Lab
   Setup 1–4), runs four close scenarios (Part 1) and, optionally, adds your own business skill
   (Part 2). Appendix B covers troubleshooting and resetting the lab for the next learner.

> [!NOTE]
> Each wizard has a Word guide with the same steps, for printing and offline reading:
> [`../Install/PeriodCloseAgent_Install_Guide.docx`](../Install/PeriodCloseAgent_Install_Guide.docx)
> for the installation and [`HOL_PeriodCloseAgent_External.docx`](HOL_PeriodCloseAgent_External.docx)
> for the lab. The wizards are the master; the Word guides are generated from them.

## What you need

| Item | Purpose |
| --- | --- |
| [`../Install/PeriodCloseAgent_Install_Wizard.html`](../Install/PeriodCloseAgent_Install_Wizard.html) | Installation and configuration, with the solution file built in (works offline). Do this first. |
| [`../Install/PeriodCloseAgent_Install_Guide.docx`](../Install/PeriodCloseAgent_Install_Guide.docx) | The installation steps in Word. |
| [`PeriodCloseAgent_HOL_Wizard.html`](PeriodCloseAgent_HOL_Wizard.html) | The hands-on lab: lab setup, close scenarios and business skills (works offline). |
| [`HOL_PeriodCloseAgent_External.docx`](HOL_PeriodCloseAgent_External.docx) | The lab steps in Word (lab setup, close scenarios, business skills). |
| [`../Solutions/PeriodCloseAgentV2_1_2_1_0_unmanaged.zip`](../Solutions/PeriodCloseAgentV2_1_2_1_0_unmanaged.zip) | The solution to import in Install Wizard Step 2. |
| [`Sample journals/`](Sample%20journals) | Payroll, IFRS 9 and IFRS 16 CSV files to upload to SharePoint in Lab Setup 2. |
| [`Business skill/pca-monthly-depreciation.md`](Business%20skill/pca-monthly-depreciation.md) | Sample skill added in Part 2 (Steps 2–5) of the lab. |
| [`Business skill/pca-skill-template.md`](Business%20skill/pca-skill-template.md) | Blank template for writing your own skill (Part 2, Step 6). |

## Before you run the lab in your own tenant

- Complete the Install Wizard. Its Step 5 creates your SharePoint site and base folder, the
  **SharePoint Configuration** row in the **Period Close Agent Admin** app and the **Period Close
  Agent User** role assignment. No skill needs editing.
- Make sure Work IQ is on for the environment and the 14 **pca-** business skills are shared with
  the lab users (Install Wizard Step 5). Otherwise the skills are hidden and the agent finds none.
- Give each responsible worker on agent-enabled tasks an email address, or review emails are not
  sent.
- Scenario 2 (Accounts payable currency revaluation) posts directly. Use a test environment.
> [!IMPORTANT]
> Production use is gated and controlled by Microsoft. Microsoft enables the Period Close Agent
> capability for production environments on request; register through the
> [Period Close Agent sign-up form](https://aka.ms/PeriodCloseAgentSignUp). Lab, evaluation and
> sandbox environments do not need this. This gating will change as the capability matures.
