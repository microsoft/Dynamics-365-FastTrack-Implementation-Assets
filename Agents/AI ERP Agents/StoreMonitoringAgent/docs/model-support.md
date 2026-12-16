# Model Support

Model support depends on the agent version and Copilot Studio harness. A model being available in Copilot Studio does not, by itself, mean it has been validated for this solution.

## V3 Preview - GitHub Copilot Harness

Store Monitoring Agent V3 uses the new Copilot Studio experience with the GitHub Copilot harness. V3 is in preview, not generally available.

| Model series | Support status |
| ------------ | -------------- |
| `gpt-6-1-sol` | Supported |

## Older Packages - Standard Harness

The older D365 Commerce Store Monitoring Agent packages use the standard Copilot Studio harness, not V3. The previously documented solution support list applies to these packages:

| Model | Support status |
| ----- | -------------- |
| GPT-5 Chat | Supported for the older standard-harness agent |
| Claude Sonnet 4.6 | Supported for the older standard-harness agent |

## Model Selection

Select one of the supported models in the Copilot Studio agent settings. Model availability can vary by environment, region, licensing, and Microsoft Copilot Studio release channel.

After changing the model, test the agent's monitoring, diagnostic, and alert-investigation topics before publishing it to production. Validate response accuracy, KQL workflow invocation, formatting, and AI-generated content disclosures.

Models not listed in this document have not been validated for this solution and are not currently supported.

