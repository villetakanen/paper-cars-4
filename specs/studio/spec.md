---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T18:21:14Z"
verified: []
---

# Studio

## Context

Paper Cars is a [testbed for the Futurice FAB software factory](../../vision.md#futurice-fab-experiment-goals). We are exploring how to develop a game when people discuss its design and make foundational engineering decisions while agents handle the implementation details. That means people and agents need a way to discuss what a design should achieve and judge the results together without having to discuss the code.

Studio is the companion application where we experiment with that form of design documentation. A spec can say that a driver must be able to see a checkpoint under a bridge. Deciding which shape or colour makes it easiest to spot at speed calls for examples we can compare. Studio gives those comparisons, the alternatives we tried and the reasoning behind our choices a home of their own. The specs stay focused on expected behaviour and binding technical constraints.

Studio combines purpose-built interactive applications with MDX explanations in articles and longer works organised into chapters. Each application can isolate part of the game so people and agents can develop, inspect and test it without setting up a full game session. A person reading about a workshop’s street frontage can turn the building and see which way the windows face. An agent reading the source can find what to look for, why it matters and which code and tests to inspect. Both read the same explanation. A shared, reproducible example gives a person and an agent the same starting point for investigating a failure seen in a browser test or during manual review.

An article can combine three kinds of content.

- **Design writing** explains what we chose, why we chose it and where it shows up in the game.
- **Live references** let readers try the current design using the game’s own code.
- **Experiments** let readers compare alternatives while a design question is open.

Live references change with the game. When a decision depends on how something looked at the time, a dated image preserves the evidence alongside the discussion.

[DESIGN.md](../../DESIGN.md) remains the project’s guide to art direction. The relevant specs define expected game behaviour, including [City Builder](../city-builder/spec.md), [Mode 2 racing](../mode-2/spec.md) and [Industrial scenery](../city-builder/paint-scenery/industrial/spec.md).

## Blueprint

### Architecture

Astro pre-renders Studio under `/studio/` using a dedicated layout, styles and browser entry.

| Studio route | Source |
| --- | --- |
| `/studio/` | Direct Markdown import of the repository’s [DESIGN.md](../../DESIGN.md) |
| `/studio/[...slug]/` | One entry from the validated MDX collection, keyed by its relative path |

The same collection supplies the topic tree on both routes. Frontmatter sets titles, labels and order. A chapter can ask for the `workbench` variant, which puts a compact heading above a study that fills the page. Studio uses the shared [application drawer](../menu/spec.md) for navigation.

Every design study is a Studio chapter, including Cars, Look-Dev, Typography and Rally Chrome. The game has no study pages of its own.

```mermaid
flowchart TD
    Design[Root DESIGN.md] --> Landing[Studio landing page]
    MDX[Validated MDX collection] --> Tree[Topic tree]
    Tree --> Landing
    Tree --> Chapters[Chapter pages]
    MDX --> Chapters
    Chapters -->|On demand| Studies[Interactive studies]
    Studies -->|Import| Shared[Shared production source]
```

Studio studies import shared production source directly. The colours chapter uses production tokens and control styles. The industrial study uses production generation, materials, lighting and rendering with deterministic inputs shared with the [workshop test](../../src/render/paintedIndustrial.test.ts).

Live examples backed by fixtures have individual Studio URLs and use shared deterministic fixtures to exercise production code. Browser tests of these examples load the same Studio pages and use the same rendered controls as human readers. They run in the `studio` test project, which starts Studio and drives the pages in Chromium. [Studio tests](../../apps/studio/tests/) The fixture and its inputs define a repeatable starting state for replaying interactions that exposed a failure.

### Constraints / NFRs

- Studio routes are available in local development and opt-in preview builds. Default builds exclude Studio routes and Studio-only content, code and assets, including leftovers from preview builds. Studio-only resources load only within Studio.
- Resolve Markdown links relative to the source file to site pages, browser-loadable assets or repository files, preserving fragments.
- Study controls affect local study state only. Studies cannot write to saved cities or source files.
- A study styles only its own contents. Article typography stops at the study’s edge, and study styles do not reach the Studio masthead, drawer or article text.
- Studio documents remain readable without WebGL. Interactive scenes load on demand and release their loops, listeners and GPU resources on removal, navigation or hot replacement. Pending loads cannot mount removed scenes.

## Scenarios

```gherkin
Feature: Studio

  Scenario: The design guide is the landing page
    Given an author edits DESIGN.md at the repository root
    When a reader opens /studio/
    Then the page displays the updated design guide

  Scenario: An MDX entry becomes a page
    Given an author adds art-direction/colours.mdx to the Studio collection
    When a reader opens /studio/art-direction/colours/
    Then the page displays the article and the reader can use its interactive components

  Rule: Readers can navigate Studio from the application drawer

    Scenario: Resume reading after dismissing the drawer
      Given a reader has scrolled down an article and changed a live study input
      When the reader opens the drawer and dismisses it without choosing a destination
      Then the article is at the same reading position and the study retains the input

    Scenario: The default build has no study pages
      Given a reader uses the default build
      When the reader requests /studio/, a study chapter or a study page at the site root such as /chrome.html
      Then the site reports that the page does not exist

  Rule: Readers and browser tests can use the same reproducible example

    Scenario: Find and open a live example
      Given a Studio chapter describes a live example with a fixture
      When a reader follows the example link
      Then Studio opens the example at its own URL with the fixture ready to use

    Scenario: Replay an interaction from a browser test
      Given a browser test records a failure at a live example URL with known fixture inputs and actions
      When a reader opens that URL and repeats the inputs and actions using the example controls
      Then the reader can inspect the same fixture state and compare the result with the failing observation
```
