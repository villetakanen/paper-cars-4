---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-21T17:21:07Z"
verified: []
---

# Mode 2 car design

These non-normative notes record the human-approved art direction for [issue #33](https://github.com/villetakanen/paper-cars-4/issues/33), alongside [DESIGN.md](../../DESIGN.md). **Ordinary cars doing extraordinary things.** Picture three cars friends could have bought second-hand in the 1980s, worked on over several weekends and taken out to rally together. The fun comes from throwing a familiar car sideways or taking it over a jump. Draw original designs with the precision of a paper scale model and the warmth of a period anime illustration.

**Reference roles.** The existing AE86 side photo is the starting point for the Sports Car’s proportions: wheelbase, overhangs and the line from bonnet to windscreen to roof to hatch. Use [Levin by GagoSahi](https://sketchfab.com/3d-models/levin-free-fc6e422844c343d7adf610ef6328a15a) as a 3D proportional guide to check how those volumes read from other angles. Look to the Hachiroku and Trueno illustrations for how to simplify the forms, and to [Northern Dusk](references/northern-dusk-mood.jpeg) for atmosphere and lighting. These are references only: build original geometry and artwork without importing or copying reference assets.

**How much detail?** A few broad planes and a dark beltline tell most of the story. Keep a fold if it changes the silhouette, explains how a panel fits or catches light where the real body would. Otherwise, try leaving it out.

**Undamaged, a car first.** Start with convincing automotive proportions: wheelbase and overhangs, cabin height, and the relationship between tires and body. Use angular, fitted panels with broad matte faces, crisp folds and sparing ink seams. Thin pillars separate distinct window panes, and wheels sit recessed in cut arches rather than hanging off the body. The folds describe how the car is put together; they aren’t arbitrary facets. Simple low-poly geometry is welcome. Avoid chunky toy proportions and extra corners that break up an otherwise clean surface.

**Paper destruction, later.** Think of panels as pieces that can buckle and take a crease individually, rather than a shell that dents uniformly. In a front-left corner impact, the bumper corner might fold inward, the left fender buckle into a sharp crease above the wheel arch, and the adjacent hood edge lift along its seam while the far side keeps its shape. This is a visual example for future work, not damage to implement in #33 or a change to current impact behaviour.

**Design shorthand:** Rally, Saloon and Off-road describe the personalities below. The table uses the game’s selection labels.

| Car | Body and folds | Rear light signature |
| --- | --- | --- |
| Sports Car | A light AE86-inspired three-door coupé turned into a weekend gravel rally project: a second-hand car friends built up over several weekends, not an expensive factory special. A lower beltline opens up a generous glasshouse with thin pillars beneath the gently sloping roof and along the long glass hatch. The gravel setup pairs chunky tyres and a raised stance with mudflaps and flared, squared arches (a hint of Quattro). Raised pop-up headlamps break the flat bonnet line, with auxiliary rally lamps and an air dam at the nose. A real wing sits above the hatch on two supports, with daylight between the wing and the body. | Two compact rectangular lamp clusters in a dark panel, with a plate between them; keep both clusters visible below the wing in low chase. |
| Family Car | A discreet executive sports saloon. Think E30 325i with a little E28 M5 authority: the doctor who takes the long way home after dropping the kids off. Use the sunset illustration’s four doors, paired round lamps and divided grille. A long bonnet, straight flanks and slim, rolled arches replace the M3 box flares. The upright cabin ends in a window kink above a stepped boot with a small rubber lip. Twin exhausts hint at the performance. | Two low, wide rectangular crimson clusters with a clear boot-width gap. |
| Jeep | A short-wheelbase three-door inspired by the early Mercedes-Benz G-Class (W460). Two folds converge towards the nose of a separate raised bonnet. Its shoulders slope down to flat fender shelves with amber indicators. A tubular guard carries twin driving lights above the horizontal grille. Lift the body over tall tyres without lengthening the wheelbase: leave daylight inside the trapezoidal arches and show the axles beneath. A side-hinged rear door carries the full-size spare. | Two small upright crimson lamps set low and outboard of the spare. |

**Factory paints.** The showroom opens on porcelain white, Alpina Blue and olive green. Reserve vermilion and cobalt for player UI. Carry the paint onto rear-facing panels so two examples of the same model read apart in chase.

| Car | Primary | Alternative | Trim |
| --- | --- | --- | --- |
| Sports Car | Porcelain white `#E8E5DC` | Graphite black `#292B30` | Black bumpers and lower body, thin beltline, dark alloys and a small club graphic |
| Family Car | Alpina Blue `#21498B` | Alpina Green `#14604B` | Understated Alpina-inspired kit: deep front valance, slim sills, twenty-spoke alloys and paired champagne-gold shoulder stripes (`#D7B675`) tapering into short segments at the rear quarters |
| Jeep | Olive green `#75804B` | Ochre yellow `#C39742` | Body-colour roof, black flares and rub strips, dark steel wheels and tubular steps |

**Two views, one design.** Garage front three-quarter is the magazine hero shot: show the nose, roofline and side folds together. Low chase favours the tail: the sloping glass hatch, elevated wing and visible rear lamps on the coupé, the stepped boot on the sedan, and the hardtop and spare on the Jeep. Keep the lamp shapes distinct without relying on bloom.

## Street scale

A [16 m square](../../specs/city-builder/grid/spec.md#constraints) leaves 8 m of asphalt on an ordinary straight. Picture two 4 m lanes with another 4 m on each side for pavement or verge. The [four cars](../../src/mode2/cars.ts) use the same dimensions for the visible model and collision body. Check wheelbase, overhangs and cabin height against the kerb and the other cars.

The sports coupé takes its 4.20 m length and 1.625 m width from [Toyota’s 1983 Corolla Levin dimensions](https://www.toyota-global.com/company/history_of_toyota/75years/vehicle_lineage/car/id60003763/). The payoff is room to slide. At 30° to the street, its footprint spans 3.51 m across the road. The previous car spanned 5.12 m at the same angle.

These Time Trial captures show the same position and speed on the starter straight. Moving the chase camera closer keeps the tail about the same size on screen. Judge the space between the tyres and the kerbs, then [check the gap between two cars in split-screen](references/car-scale-split.png).

| Before | 16 m square |
| --- | --- |
| ![Original sports car passing the grandstand](references/car-scale-before.png) | ![Rescaled coupé with more room on each side at the same point](references/car-scale-16m.png) |

**Review the intended appearance.** Compare all three cars with their intended panels, glazing, wheels, ink and liveries against the [Northern Dusk reference](references/northern-dusk-mood.jpeg). Look at how the illustrated car sits on the road: distinct panes and dark, tucked-in wheels hold up in cool shadows, while warm dusk light picks out the body planes. Use Garage front three-quarter to inspect the construction, then judge the cars on the actual Mode 2 street through the low chase camera, including at split-screen size. Check that they read as convincing cars in that light and that the rear details and factory paints still distinguish them in motion. Silhouettes are a secondary identity check, not a clay-first review gate.
