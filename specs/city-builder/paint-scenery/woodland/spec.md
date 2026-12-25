---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T06:50:54Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T06:18:36Z"
---

# Woodland

## Context

Woodland paint lets players make a continuous wooded landscape from individual cell edits. Loose clusters and clearings give hillsides a natural shape and leave room for a road to pass through.

[Paint scenery](../spec.md)

## Blueprint

Woodland uses supplied or Kenney vegetation and rock assets.

## Scenarios

```gherkin
Feature: Woodland

  Rule: Woodland follows the terrain and grows independently of street access

    Scenario: Grow a woodland across uneven terrain
      Given an open hillside away from any road
      When the player paints adjacent cells Woodland one at a time
      Then loose clusters of trees extend across the shared cell boundaries and follow the shape of the hillside
      And the trees vary in silhouette, size and spacing across the woodland
      And clearings, rocks and shrubs break up the clusters
      And the woodland thins into its surroundings with an irregular edge

    Scenario: Adapt to a road through a woodland
      Given a continuous woodland occupies a hillside
      When the player places a road through it
      Then the roadside edge of the woodland follows the road's course and leaves the road clear
      And woodland remains on both sides, including painted ground without street access

    Scenario: Reflect the ground around a woodland edge
      Given woodland meets exposed ground on a hillside
      When the player changes the nearby ground material
      Then the woodland edge details respond to the new ground material
```
