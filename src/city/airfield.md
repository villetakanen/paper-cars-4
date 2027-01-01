---
generated:
  by: openai-codex/gpt-6
  at: "2027-01-01T06:32:13Z"
verified: []
---

# Playground Airfield Builder record

This sequence reproduces the bundled [Airfield layout](./airfield.ts) in an empty saved city using the **Builder tool strip**, the Stage and **Rotate selection**. Leave the Build Palette and its Tools pane untouched throughout.

## Build the Airfield

1. Open **Track Builder**, then **Open Builder navigation** → **Saved cities**. Enter `Playground Airfield` in **New city name** and choose **Create city**.
2. In the **Paint terrain** group, choose **Asphalt**. Paint one cell at a time in the order below. Use the mouse wheel and arrow keys, or pinch and pan with two fingers, to bring cells into view. Click once on mouse, or tap to preview and tap the same cell again to confirm on touch. Use the same confirmation method for the placements in step 3.

   | Order | Cells to paint |
   | --- | --- |
   | 1 | Rows `z = −3` through `3`. In each row, paint `x = −3` through `3`. |
   | 2 | Row `z = −4`, then row `z = 4`. In each row, paint `x = −4` through `4`. |
   | 3 | Column `x = −4`, then column `x = 4`. In each column, paint `z = −3` through `3`. |
   | 4 | Row `z = −5`, then row `z = −6`. In each row, paint `x = −4` through `4`. |

3. Use the tool strip to place the road, marker and markings in the order shown. To open a group’s flyout, press the active slot again. Set the preview orientation with **Rotate selection** or the `R` and `L` keys before confirming each placement. Place every marking on the asphalt terrain. **Start / Finish** is the sole marker.

   | Tool group and choice | Anchor `(x, z)` | Orientation |
   | --- | --- | --- |
   | **Roads** → **Straight** | `(0, 3)` | `90°`, north–south |
   | **Race markers** → **Start / Finish** | `(0, 3)` | On the straight road deck |
   | **Markings** → **Solid line** | `(0, 2)`, then `(0, 1)` | `0°` for both, across the launch path |
   | **Markings** → **Arrow** | `(−1, 0)`, then `(1, −1)` | `90°` east, then `270°` west |
   | **Markings** → **Quarter circle** | `(1, −5)`, `(2, −3)`, `(0, −2)`, `(−1, −4)` | `0°`, `90°`, `180°`, `270°` in that order |

The 99 Asphalt cells remain flat at step `0`. The pad measures 9 × 11 cells (144 × 176 m). Keep the north and south rows (`z = −6` and `4`) and west and east columns (`x = −4` and `4`) clear for future approaches. For donuts, use the bare asphalt west of the launch path (`x = −4` through `−2`, `z = −1` through `3`), east of it (`x = 2` through `4`, `z = 0` through `3`), or inside the practice ring. The four 2 × 2 quarter arcs form a ring centred at `(0.5, −3.5)` with a 24 m centreline radius.

## Reopen and take a Test Drive

1. After the edits auto-save, use **Open Builder navigation** → **Back to menu**. Re-enter **Track Builder** and choose **Open Builder navigation** → **Saved cities** → **Playground Airfield**. Confirm that the asphalt pad, launch road, Start / Finish and eight markings are present.
2. Press **DRIVE**. The Rally Car starts stationary on the road at `(0, 3)`, facing north (`−Z`). Drive north from Start / Finish and check from the chase view that you can read the two braking stripes, alternating slalom arrows and continuous practice ring as you approach them. Choose **Leave Free Drive** to return to the same city in Builder.

## Open playtest question

On your first high-speed approach in the Rally Car, is there enough room to read the stripes, brake and steer through the alternating cues before reaching the ring? If not, where does the approach first feel too short?
