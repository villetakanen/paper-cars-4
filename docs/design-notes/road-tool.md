---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T14:28:46Z"
verified: []
---

# Road tool

[Road tool specification](../../specs/city-builder/road-tool/spec.md)

The Roads slot follows Paint terrain in the toolbar. Straight and Corner lay single tiles. Large Sweeping Corner spans multiple tiles. All three lay asphalt that follows the terrain where the shape fits, preserving the ground paint beneath it. The selected orientation sets the footprint and exits. On an existing road, the selected shape and orientation replace the targeted piece under the usual footprint and deck rules. This gives players direct control over each new stretch of road. [Toolbar](../../specs/city-builder/toolbar/spec.md) · [Grid](../../specs/city-builder/grid/spec.md) · [Road placement](../../specs/city-builder/road-placement/spec.md)

Matching exits join where they meet. An approach that meets a straight at right angles turns that straight into a T. An approach that meets the missing arm of a T turns it into a four-way junction. Curves keep their shape and join only at their existing openings.

A regular road end has one opening. When a straight has exactly one connection and the terrain permits it, the end takes the place of that straight, facing the connection. This works whether the far side faces empty ground or the closed side of a curve. An isolated straight keeps both openings so the player can build in either direction. A curve keeps its shape even with a free exit. No extra tile is occupied.

On flat ground, place a second straight in line with an isolated straight. The white preview shows two regular road ends facing each other. Both tiles now have one connection, so both become ends in the same edit. Extend the street by one tile and the middle tile reopens into a straight. Bridging two ends reopens both.

The white hover preview shows every proposed change, including the placed or replacement road, reshaped neighbours, and road ends that appear or reopen. Confirming applies the previewed changes together as one edit. One undo restores every affected piece. The player can see how the street will join before committing. [Stage](../../specs/city-builder/stage/spec.md) · [City Builder](../../specs/city-builder/spec.md)

For example, add a straight immediately south of an east–west road and orient it north–south. On compatible terrain, the white preview shows the new approach and the east–west road turned into a T. Confirm, then add another north–south straight on the north side to complete the four-way junction. One undo removes that last approach and restores the T.
