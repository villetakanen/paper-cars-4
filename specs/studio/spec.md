---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T11:13:38Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T11:15:12Z"
---

# Studio

## Context

Paper Cars is a [testbed for the Futurice FAB software factory](../../vision.md#futurice-fab-experiment-goals). We are exploring how to develop a game when people discuss its design and make foundational engineering decisions while agents handle the implementation details. That means people and agents need a way to discuss what a design should achieve and judge the results together without having to discuss the code.

Studio is the companion application where we experiment with that form of design documentation. A spec can say that a driver must be able to see a checkpoint under a bridge. Deciding which shape or colour makes it easiest to spot at speed calls for examples we can compare. Studio gives those comparisons, the alternatives we tried and the reasoning behind our choices a home of their own. The specs stay focused on expected behaviour and binding technical constraints.

We write the documentation as MDX articles and longer works organised into chapters. MDX lets us put interactive parts of the game alongside the discussion of their design and use. A person reading about a workshop’s street frontage can turn the building and see which way the windows face. An agent reading the source can find what to look for, why it matters and which code and tests to inspect. Both read the same explanation.

An article can combine three kinds of content.

- **Design writing** explains design principles, how we apply them and why we make particular choices.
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

The same collection supplies the topic tree on both routes. Frontmatter sets titles, labels and order.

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

### Constraints / NFRs

- Studio routes are available in local development and opt-in preview builds. Default builds exclude Studio routes and Studio-only content, code and assets, including leftovers from preview builds. Studio-only resources load only within Studio.
- Resolve Markdown links relative to the source file to site pages, browser-loadable assets or repository files, preserving fragments.
- Study controls affect local study state only. Studies cannot write to saved cities or source files.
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

  Scenario: Every Studio page has the same sidebar
    Given the Studio collection contains several published entries
    When a reader opens the landing page or any article
    Then the sidebar shows the same topic tree with links to the landing page and every published entry
```
