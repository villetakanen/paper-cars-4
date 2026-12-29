---
generated:
  by: anthropic/claude-fable-5-2
  at: '2026-12-22T20:37:24Z'
verified: []
---

# Race audio

## Context

Both race modes play a soundtrack and engine sound. The soundtrack is generated while it plays instead of being a recording. Its style is 1980s Japanese city pop: a tight drum kit, syncopated funk bass, electric piano on major-seventh chords, clean guitar chops, brass stabs and a singing synth melody. Each car has an engine voice that follows its speed, gear and throttle. All sound is synthesised in the browser; the game ships no audio files. [Mode 2 racing](../spec.md) owns the Garage, countdown, race and results screens that this audio accompanies.

## Blueprint

### Soundtrack

- Music starts when the player enters the Garage from either race mode and continues through the countdown, the race, the results and any rematch until the player leaves.
- Each visit plays a different tune. Within a visit the tune does not repeat a fixed loop: it moves through eight-bar sections that change key, chord progression and lead instrument.
- The band enters in stages: drums and electric piano first, then bass and guitar, then the melody, then brass from the second section.
- Each section has a hook: its opening two-bar phrase returns before the section ends on a held note, and a drum fill leads into the next section.
- The melody alternates between a synth lead and a bell-like voice, and rests for some sections.
- Tempo is steady at 116 beats per minute and does not react to the race.

### Engine sound

- Each car's engine is heard from the start of the countdown until the race finishes.
- Pitch rises with speed inside a gear and drops at each upshift. Cars without a modelled gearbox still sound as if they shift.
- Holding the throttle makes the engine louder and brighter; lifting off makes it quieter and duller at the same pitch.
- During the countdown the car is held, and the throttle revs the engine.
- With the throttle held in the air, the engine flares above its on-road pitch.
- The five cars have distinct voices. The Truck is the lowest.
- In a split-screen race, player 1's engine sits towards the left and player 2's towards the right.

### Sound control

- A Sound button is available in the Garage and during the race, and the M key toggles it. It silences music and engines together.
- The Sound button follows Leave race in keyboard tab order.
- The choice is remembered on the device for later visits.
- Browsers may hold audio until the first click, tap or key press on the page; sound starts at that point without a separate prompt.
- Sound pauses while the page is hidden and resumes when it is shown again.
- Where the browser offers no audio, the race plays in silence and the Sound button is not shown.

### Architecture

`src/audio/score.ts` composes each bar from a seed and a bar number, and `src/audio/engineTone.ts` maps a car's state to engine speed and load. Neither touches the browser. `src/audio/raceAudio.ts` plays both through Web Audio and owns the Sound button.

## Scenarios

```gherkin
Feature: Race audio

  Scenario Outline: Hear music from the Garage through the race
    Given sound is on
    When the player opens <mode> from the launch menu
    Then music plays in the Garage
    And it keeps playing through the countdown, the race and the results

    Examples:
      | mode         |
      | Time Trial   |
      | Split-screen |

  Scenario: Hear a different tune on the next visit
    Given the player has heard the opening of the music in one visit
    When they leave and open a race mode again
    Then the music opens with a different tune in the same style

  Scenario: Hear the engine follow the car
    Given a race has started
    When the player holds the throttle from a standstill
    Then the engine pitch rises with speed
    And it drops at each gear change before rising again
    When the player releases the throttle
    Then the engine becomes quieter and duller

  Scenario: Rev on the grid
    Given the countdown is running
    When the player holds the throttle
    Then the engine revs while the car stays on the grid

  Scenario: Engines stop at the finish
    Given a race is in progress
    When the race finishes
    Then the engine sound fades out
    And the music continues on the results screen

  Scenario: Turn sound off and keep it off
    Given sound is on
    When the player presses the Sound button or the M key
    Then music and engines are silent
    And the Sound button shows that sound is off
    When the player leaves and later opens a race mode again
    Then sound is still off

  Scenario: Pause sound while the page is hidden
    Given music is playing
    When the player switches to another browser tab
    Then the sound pauses
    When they return to the game
    Then the sound resumes
```
