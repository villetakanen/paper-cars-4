---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-22T09:20:00Z"
verified: []
---

# Look-Dev comparison assets

## Tiles 01A–01C · City Kit Roads

The straight, both corners, their shared colormap and [CC0 license](../../../public/assets/kenney/city-kit-roads/License.txt)
come from [Kenney City Kit Roads 2.0](https://kenney.nl/assets/city-kit-roads)
via a [pinned archive](https://github.com/series-ai/jam-ready-assets/tree/88e1f81fe021d31420d606c5a38f99aeaa79a151/kenney-city-kit-roads/3D/city).
The bench loads the original GLBs and texture unchanged. At 16 m per tile,
the two raised pavements each occupy 1.6 m and the road between them spans
12.8 m. The two grass studies remove the raised pavement faces on one or
both sides of a clone and add a 40 cm gravel strip alongside the original
asphalt. The three views share a camera and lighting. The [playable catalog](../../city/cityKitRoads.ts)
uses the same six street models as 01A–01D. It extracts their marked
asphalt faces and fits the curb or gravel shoulder to the terrain paint.

The one-tile `road-bend.glb` and two-by-two `road-curve.glb` have 8 m
and 24 m centreline radii. Both carry the straight’s cross-section through
a quarter turn. The mixed treatment keeps the original outer pavement.
The inner gravel follows each chord of the original curb.

## Tile 01D · Connected streets

The same archive supplies `road-intersection.glb` (T-junction),
`road-crossroad.glb` (four-way junction) and `road-crossing.glb`
(pedestrian crossing). Both approaches use a copy of the straight with
the sidewalk ends narrowed and lowered to meet the gravel shoulders.
The junctions, markings and road decks retain their original geometry.
[Street layout](../connectedStreet.ts) and [edge treatments](../roadEdges.ts)
are local to Look-Dev.

## Tile 01E · Mountain pass

The [pass](../mountainRoad.ts) uses the same archive’s unmodified
`road-slant-curve.glb` on both approaches. Each instance stretches along
its travel axis from 32 m to 64 m, keeping the 8 m rise and original
cross-section. The 24 m radius bend stays level. The ridge follows the
twelve chords of the outer pavement and uses the game’s rock cutting and
retaining wall renderer. This is a visual study only.

## Tile 01F · Street furniture

The [furnished pass](../passFurniture.ts) uses the same cameras and road
as 01E. The pinned City Kit Roads archive supplies `light-curved.glb`,
`road-curve-barrier.glb`, `road-slant-curve-barrier.glb` and
`road-straight-barrier-end.glb`. The bench keeps the valley side of each
barrier pair, stretches the sloped sections with the road and scales the
lamps to 82%. Barrier shadow casting is disabled to avoid stripes across
the pavement at preview resolution. The [signs](../../render/roadFurniture.ts)
are original geometry. In the game the wide sweeping bend uses the
chevrons, curved lamps and inner barrier when it cuts through a bank.

## Tile 01G · Market Corner

[Market Corner](../marketCorner.ts) places three [generated buildings](../../city/buildings.ts)
along one raised pavement. The study uses the playable city's building
renderer, storey heights and materials. The starter city seed determines the
roofs, colours and window counts. The Sports Car provides scale across the
board. Driver uses the race camera's stationary pose. Compare the views at
`/lookdev.html#market-corner`.

## Tile 06 · Foliage

Kenney [Road Block Kit 2.0](https://kenney.nl/assets/road-block-kit),
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The official
Kenney download on 2026-12-17 contained 317 GLBs, matching the
[kit inventory](../../../docs/design-notes/road-block-kit-inventory.md).
Archive SHA-256: `b71a26facc25ca5477dce40acd4091a9c98da16a11ab524ee1dd8418b9c58a79`.
The original [License.txt](License.txt) is included unchanged.

These unchanged files from `Models/GLB format/` represent three forms on the
right side of the dev-only Foliage A/B tile:

- `tree.glb` — broadleaf tree
- `tree-pine.glb` — pine
- `rocks-grey.glb` — grey rock cluster

All three reference `Textures/colormap.png`, which is byte-for-byte identical
to the [existing Road Block Kit colormap](../../../public/assets/kenney/road-block-kit/Textures/colormap.png)
(SHA-256: `199c2008e2590fa8e27bca3f5c08d4695664e1c7b250b4446ae43e9611432be9`).
Look-Dev loads that copy rather than vendoring it again. These comparisons do
not select assets for the production catalogue.
