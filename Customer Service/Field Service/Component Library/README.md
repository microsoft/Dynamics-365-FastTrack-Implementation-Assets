# Field Service Component Library

## Developer Tools

- [PCF Workbench](Tools/PCF-Workbench) - Local PCF development and testing
  harness with mock data, device emulation, saved scenarios, and diagnostics.
  See its migration guide for source provenance and existing npm distribution.

## Universal Resource Scheduling (URS) Components

Microsoft's FastTrack implementation assets for Universal Resource Scheduling (URS) in Dynamics 365 Field Service provide components for managing schedule board settings, including both standard and virtual configurations. These components help organizations customize and optimize their resource scheduling capabilities within Field Service implementations.

### Schedule Board Settings Management Component

A Power Apps Component Framework (PCF) control that enhances Dynamics 365 Field Service by providing an intuitive interface for managing Schedule Board configurations, including the ability to copy, delete, and toggle schedule board tabs. This component helps dispatchers efficiently manage multiple board views with different settings, addressing a common need for "Save As" functionality in schedule board management.

### Schedule Board Settings Management Component (Virtual)

A specialized virtual PCF control variant of the Schedule Board Settings Management PCF control. This component provides the same robust configuration management capabilities as the standard version but is using the virtual PCF control framework for faster load times and a smaller bundle.js file size.

## Vendor Self-Service
The Vendor Self-Service solution enables organizations using Dynamics 365 Field Service to efficiently manage external vendors and contractors. This solution automates the process of setting up vendor resources, managing their characteristics, and handling their access to the system. Ultimately these resources can then login to the Field Service mobile app to do field work.

## InfoCard

[InfoCard](FSMobile/InfoCard) is a configurable, read-only PCF sample that
consolidates model-driven form fields into compact mobile-friendly cards.
It includes source, test scenarios, and solution packaging. See its migration
guide for provenance and the status of existing downloadable releases.

## Service Report
A Power Apps Component Framework (PCF) control that enhances Dynamics 365 Field Service by providing ability for technicians to create service reports. Service reports are essential for documenting a field technician’s work, including completed tasks and used parts. This sample PCF control enables technicians to generate reports, capture customer signatures, save the report to timeline, and share them as PDFs. This works even when the technician is offline. Admins or developers can import this sample solution and customize it using provided source code and templates.
