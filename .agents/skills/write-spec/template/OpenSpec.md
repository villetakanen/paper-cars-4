---
generated:
  by: openai-codex/gpt-6
  at: "2026-11-30T18:53:15Z"
verified: []
---

# Row export

## Purpose

Readers select the subset they intend to share before exporting, so they can hand off that subset without manually removing unrelated rows from the file.

## Requirements

### Requirement: Export selected rows

The system SHALL export up to 20 selected rows. If more than 20 rows are selected, the system SHALL show an error and create no file.

#### Scenario: Export exactly 20 rows

- **GIVEN** a reader has selected 20 rows
- **WHEN** the reader requests an export
- **THEN** the file contains all 20 selected rows

#### Scenario: Export more than 20 rows

- **GIVEN** a reader has selected 21 rows
- **WHEN** the reader requests an export
- **THEN** the reader sees an error
- **AND** no file is created
