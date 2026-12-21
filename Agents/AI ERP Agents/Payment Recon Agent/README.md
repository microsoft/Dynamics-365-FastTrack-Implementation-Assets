# Payment Recon V2

This repository contains the **Payment Recon Agent** — automated payment reconciliation for
**Microsoft Dynamics 365 Commerce**, running on **Microsoft Azure** and **Microsoft Power Platform**.

## Architecture

```mermaid
flowchart LR
    subgraph Sources["Data sources"]
        FO["Dynamics 365 F&amp;O / Commerce<br/>PaymentTransactionDataExport (.axpp)"]
        PSP["Payment processor (PSP)<br/>payment CSV files"]
        Adyen["Adyen<br/>webhook"]
    end

    subgraph PowerPlatform["Power Platform (UI + orchestration)"]
        App["Power App<br/>file upload + results dashboard"]
        Flow["Cloud Flow<br/>triggers Data Factory + invokes the agent"]
        Agent["Copilot Studio agent<br/>Payment Recon: reconciliation engine"]
        Admin["Copilot Studio agent<br/>Payment Recon Admin: rules"]
        AdyenFlow["Power Automate<br/>Adyen file integration"]
    end

    subgraph Azure["Azure (data layer)"]
        Blob["Azure Blob Storage<br/>4 containers: commerce/payment, in/out"]
        ADF["Azure Data Factory<br/>CSV ingestion: Blob to SQL staging"]
        SQL[("Azure SQL Database<br/>staging, active, history + rules")]
    end

    FO -->|"exports commerce payment transactions"| Blob
    PSP -->|"uploaded in the Power App"| App
    App -->|"commerce + PSP files"| Blob
    Adyen -->|"webhook"| AdyenFlow
    AdyenFlow -->|"payment files"| Blob
    Flow -->|"triggers ingestion"| ADF
    Blob --> ADF
    ADF -->|"staging"| SQL
    Flow -->|"invokes"| Agent
    Agent -->|"reconcile: settled Policy-1, refunds Policy-2"| SQL
    Admin -->|"manage reconciliation rules"| SQL
    SQL -->|"matched / unmatched / exceptions"| App
```

**Data flow:** Upload → Ingest (ADF) → Preprocess → Reconcile → Archive → Report.
Matched records are archived to history; unmatched rows stay for the next run. Component details
are in [PaymentReconAgent/README.md](PaymentReconAgent/README.md).

## Repository layout

```
PaymentReconAgent/                     the agent solution + deployment package
├─ README.md                           agent overview & architecture
├─ INSTALL.md                          quick-start install notes
├─ Deployment/                         scripts, ARM templates, SQL, and the Power Platform solution
│  ├─ Install-PaymentRecon.cmd         primary installer entry point
│  ├─ DEPLOYMENT.md                    full step-by-step deployment guide
│  └─ Solutions/                       merged Power Platform solution (.zip)
└─ Samples/                            sample CSV files for validation

PaymentTransactionDataExport/          Dynamics 365 F&O project (.axpp) to export payment transactions

Adyen Integration/                     Azure setup for the Adyen webhook → Power Automate integration
├─ Setup-AdyenIntegration.cmd          launcher for the Azure setup script
├─ Setup-AdyenIntegration.ps1          provisions Key Vault + Entra app, returns credentials
└─ AdyenPaymentFileIntegration_*.zip   Power Platform solution for the Adyen file integration
```

## Where to start

| I want to… | Go to |
|------------|-------|
| Understand what the agent does | [PaymentReconAgent/README.md](PaymentReconAgent/README.md) |
| Deploy it end-to-end | [PaymentReconAgent/Deployment/DEPLOYMENT.md](PaymentReconAgent/Deployment/DEPLOYMENT.md) |
| Quick install notes | [PaymentReconAgent/INSTALL.md](PaymentReconAgent/INSTALL.md) |
| Export payment data from D365 F&O | [PaymentTransactionDataExport/README.md](PaymentTransactionDataExport/README.md) |
| Set up the Adyen integration | [Adyen Integration/README.md](Adyen%20Integration/README.md) |
