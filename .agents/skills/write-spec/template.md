---
generated:
  by: <producer/version or human:id>
  at: "<current RFC 3339 timestamp>"
verified: []
# Blueprint is optional: omit it when no architectural boundaries, technical landscape or non-functional requirements bind the feature.
# Subheadings inside Blueprint (such as Architecture, Constraints or Non-functional requirements) are optional examples, not a fixed list.
---

# Row export

## Context

Readers often need to share a subset of filtered rows without hand-editing a full table dump. Exporting only the selected rows synchronously keeps the flow immediate, while capping the synchronous batch size protects request latency for other readers.

## Blueprint

### Architecture

Exports run synchronously through `POST /api/exports/rows` against the read replica and stream UTF-8 CSV using the shared encoder in `src/export/csv.ts`.

### Constraints

- Synchronous requests accept at most 20 selected rows.
- Exported payloads are streamed directly to the caller and are never written to disk or application logs.

## Scenarios

```gherkin
Feature: Row export

  Rule: Synchronous export accepts up to 20 selected rows

    Scenario: Export at the batch limit
      Given a reader has selected 20 rows
      When the reader requests an export
      Then the response returns a CSV file containing those 20 rows with a header

    Scenario: Reject a selection above the batch limit
      Given a reader has selected 21 rows
      When the reader requests an export
      Then the request fails with a batch-size error
      And no export file is returned
```
