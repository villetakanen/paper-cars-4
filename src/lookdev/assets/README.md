---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-17T10:02:49Z"
verified: []
---

# Tile 06 comparison assets

Kenney [Road Block Kit 2.0](https://kenney.nl/assets/road-block-kit),
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The official
Kenney download on 2026-12-17 contained 317 GLBs, matching the
[iteration 03 inventory](../../../docs/iterations/03.md#road-block-kit-20-inventory).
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
