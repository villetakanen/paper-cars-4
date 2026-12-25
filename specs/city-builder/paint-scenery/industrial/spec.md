---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T06:50:54Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T06:18:36Z"
---

# Industrial

## Context

Industrial paint lets players lay out a district by placing streets and marking the surrounding land for industrial use. Street-facing workshops and entrances make the frontage legible, with larger buildings and service yards set farther back.

[Paint scenery](../spec.md)

## Scenarios

```gherkin
Feature: Industrial

  Rule: Industrial development follows street frontage into the painted area

    Scenario: Paint an industrial area away from a street
      Given open ground without street access
      When the player paints adjacent cells Industrial one at a time
      Then the painted area reads as a sparse unused lot with scattered details such as gravel patches, stacked materials or occasional fencing

    Scenario: A bridge passes above the lot
      Given an unused Industrial lot without accessible ground-level frontage
      When an elevated street passes beside it without a ground-level approach
      Then the lot stays undeveloped

    Scenario: Develop a lot when a street reaches it
      Given a deep, level painted Industrial area reads as an unused lot because it has no street access
      And the area has space for warehouses spanning multiple cells
      When the player adds a street along its edge
      Then entrances and workshops face the street
      And larger warehouse footprints span painted cells farther in
      And yards and equipment sit behind the street-facing development

    Scenario: Recognise different buildings along a working street
      Given a long level street with Industrial paint several cells deep
      When the player views the district from Builder and drives along the street
      Then the existing procedural building styles give the street varied silhouettes, heights and entrances
      And the district includes buildings spanning two cells by one where space allows
      And the buildings share a bright, optimistic technical character

    Scenario: Extend a street around the corner of an industrial area
      Given a painted Industrial area has developed along one street
      When the player extends the street around the corner along another edge of the area
      Then the industrial layout adapts to the new frontage with street-facing development along the extension

    Scenario: Lose the last street serving an industrial area
      Given an industrial area fronts its only serving street
      When the player removes that street
      Then the area returns to a sparse unused lot

  Rule: Industrial buildings fit level ground and lot details respond to nearby materials

    Scenario: Develop street frontage on uneven ground
      Given street access along a painted Industrial area that includes level and sloping ground
      When the industrial scenery is generated
      Then each building occupies a level footprint
      And the terrain keeps its existing shape

    Scenario: Reflect the ground beside an industrial lot
      Given an Industrial lot meets exposed ground
      When the player changes the nearby ground material
      Then the visible lot details respond to the new ground material
```
