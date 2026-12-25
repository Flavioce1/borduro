# Borduro design system

Tokens (colors, type, shape, elevation, motion) live in `app/renderer/src/styles/tokens.css`, for the light theme
and the dark theme. `app/renderer/src/styles/interface.css` holds the component classes and the screen layouts.
Nothing in a screen uses a raw color or duration: everything goes through a token.

## Direction

Borduro is a tool you read mid-effort, so the interface is calm and the figures are loud. Three ideas carry it:

- **The echelon.** The emblem's three leaning blades give the app its one decorative gesture: a lean of
  `--lean` (−24°), used for the light on the stage, the navigation marker and the reserve gauge. Nothing else leans.
- **The stage.** A dark forest-green showroom holds the 3D home trainer on the start screen and in the first-time
  setup. It is the same in both themes, and it is the only place where the app is theatrical.
- **Bike-computer figures.** Measurements are set in a condensed, heavy cut of the typeface with tabular numerals;
  labels stay small and quiet beside them.

## Brand

- **Name:** Borduro comes from *la bordure*, French for the echelon: splitting the bunch in a crosswind, the
  tactical move the coach is built to judge.
- **Emblem** (`build/icon.svg`, `build/icon.png`): three leaning blades in an echelon on a forest-green squircle,
  from the bunch at the back (moss `#4E7A4A`, 52% opacity) to the attack at the front (gold `#D9A652`, lichen
  `#EEF1D6` tip). Its four colors (forest `#0E2F1E`, moss, gold, lichen) are the base of the palette below.
- **Voice:** plain verbs, sentence case, numbers with their unit. The coach speaks like a sports director on the
  radio: one or two sentences, the verdict first.
- **French:** the rider is *tu*, and one thing has one name, the one cyclists use: *réserve* (W′), *aspiration* (draft),
  *faire la jonction* (bridge), *exploser* and *une défaillance* (blow up, bonk), *coureurs proches* (nearby riders),
  *condition physique* (fitness), *home-trainer*. Texts are typed with ordinary spaces:
  [`typography.ts`](../app/shared/i18n/typography.ts) adds the no-break ones, and `tests/frenchText.test.ts` checks both.
  A text without `t()`, or a number without the format of the language, fails `tests/untranslated.test.ts`.

## Principles

- Every screen has one priority. In the race window it is the verdict; the reserve and power come second, and
  everything else is hidden behind *Details*.
- The race window is read from the saddle, about a meter away: the answer is at least 17 px, the reserve and power 42 px,
  labels 13 px or more. A four-line answer fits next to the relief without scrolling.
- Real copy and real figures everywhere, in screens, tests and screenshots: no placeholder text.
- Keyboard first: every control is reachable with the keyboard and shows a visible focus ring; targets are large
  enough to hit mid-effort.
- The same interface on macOS and Windows: no native macOS controls.

## Typography

One family, [Archivo](https://github.com/Omnibus-Type/Archivo) (variable, weight and width axes), does everything:

| Role | Width (`font-stretch`) | Weight | Use |
| --- | --- | --- | --- |
| Display | 108–118% | 660–720 | Screen titles, section titles |
| Verdict | 62–125%, by length | 800 | The coach's verdict in the race window; short words go wide, long ones narrow |
| Figures | 80–84% | 640–660 | Power, reserve, time, distance; always `tabular-nums` |
| Text | 96–100% | 400–560 | Body, labels, controls |

Sentence case everywhere. No all-caps labels, no monospace for data.

## Color

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--canvas` | `#F1F4EE` | `#07130D` | Window background |
| `--surface` | `#FFFFFF` | `#0D1C14` | Panels |
| `--ink` / `--ink-soft` | `#0C1F15` / `#43564A` | `#E9EFE3` / `#A5B9A9` | Text and secondary text |
| `--line` / `--line-strong` | `#DCE3D9` / `#7D8D81` | `#1C3224` / `#567862` | Hairlines; control borders (3:1 on the surface) |
| `--primary` | `#0E2F1E` forest | `#E2B35A` gold | The one primary action of a screen |
| `--ring` | `#2E6A3D` | `#E2B35A` | Keyboard focus |
| `--reserve` | `#A8771C` | `#E2B35A` | W′ reserve, and nothing else |
| `--go` / `--partial` / `--no` | `#176B37` / `#835600` / `#A8301F` | `#7FD68C` / `#F3C063` / `#F48A75` | The three verdicts, each with a soft background |
| `--series` | `#3F7A45` | `#7FBF7A` | Chart marks |
| `--series-2` | `#6A5FB0` | `#A59BE8` | The second series of a chart (fatigue), always named in a key |
| `--stage-*` | `#1D4A33` → `#081A11`, ink `#EEF1D6`, gold `#E2B35A` | slightly deeper | The stage |

Gold and the three verdict colors carry meaning and are never decoration. Every verdict is also spelled out in
words, and sensor states are written, so nothing depends on color alone. Text and controls meet WCAG AA in both themes.
When the system asks for more contrast (`prefers-contrast: more`), hairlines and quiet text get stronger. Under a Windows
contrast theme (`forced-colors`), everything drawn with a background (gauge, bars, switches, status dots) takes the
colors of that theme: a new mark of this kind must be added to that list in `interface.css`.

## Shape, elevation, spacing

- Radii: `--radius-control` 10 px (buttons, inputs), `--radius-panel` 18 px (panels), `--radius-stage` 22 px (the stage).
- Elevation: `--shadow-1` for panels, `--shadow-2` for the stage and anything floating, `--shadow-press` for a pressed
  control. Shadows are tinted with forest green in the light theme and are plain depth in the dark theme.
- Spacing follows a 4 px grid; the page gutter scales with the window, from 14 px to 36 px.
- Icons: [Lucide](https://lucide.dev), 16–20 px, always next to a label or carrying an `aria-label`.

## Data

- A chart with text in it is drawn at the width of its panel (`lib/useWidth.ts`), never scaled: its labels stay 11 px.
- Two lines on one plot differ by their dash as well as by their color.
- The power curve is an inline SVG: one series, a wash under it, the critical power as a labeled reference line,
  a crosshair with a tooltip under the pointer, and the same numbers in a table underneath.
- The race curves of the review are three plots on one time axis (power, heart rate, reserve), each with its own
  scale and never two scales on one plot. Power wears `--series`, heart rate `--ink-soft`, the reserve `--reserve`.
  The advice sits in a lane above, one icon per verdict so that color is never alone; the pointer or the arrow keys
  read the values, a press opens the advice, and a table gives the same figures. A hole in a curve is a missing reading.
- Progress is two plots on one time axis, each with its own scale: fitness and fatigue (dashed) day by day, the load of each
  week as bars. A day without enough history or power leaves a hole in the lines, and a sentence says why. The bar of
  the current week is lighter, since the week is not over. The same numbers open in a table.
- The reserve gauge is a bar cut in leaning segments; its value is always written next to it.
- The pace plan is three plots on one distance axis, each with its own scale: the power of each stretch as bars from
  zero (climbs in `--series`), the relief, the reserve in gold. The watts are written over the bars; a stretch too
  short for its figure is in the tooltip and in the table underneath. It sits under the start
  screen, which fits the window without it: the card of the route sums it up in one line, or says why there is none.
- The relief strip of the race window draws the course from start to finish: one line with a wash under it, the next
  climb filled, the road already ridden faded, a dot for the rider. Distance, length and grade of the climb are written
  above it. It takes the place of the progress bar, only when the road ahead is known; road nobody rode is left blank.
- The image to share is a poster of the race, 4:5, drawn on a canvas with the stage's tokens, the same in both themes: the
  route as its title, three figures, the relief over distance, the power over time. Its light falls along the lean. Personal figures
  (heart rate, W/kg, weight) are switches, off each time; the canvas carries what it says as its `aria-label`.
- Figures count to their new value in under half a second; the verdict itself never counts or scrolls.

## Screen readers

- A new screen moves the focus to its title; the race window takes it itself when it opens.
- The advice is announced from one hidden line: the verdict at once, then the whole sentence when it is complete. The
  visible text, which arrives word by word, is not a live region. With the coach's voice on, only the headline is announced.
- A button whose label says what it will do ("Mute the coach") has no `aria-pressed`: the two would contradict each other.

## Motion

Tokens: `--dur-1` 120 ms (press), `--dur-2` 200 ms (hover, toggles), `--dur-3` 320 ms (panels, steps), `--dur-4`
560 ms (the stage, the verdict); easings `--ease-out`, `--ease-in-out` and `--ease-spring`.

- Motion answers an action or a change of state: a step sliding in, the navigation marker moving to the active
  tab, the verdict landing, the theme cross-fading. There is one entrance per screen, not one per element.
- Movement is animated with `transform` and `opacity`, so it runs on the compositor.
- In the race window, only what is in progress loops: a pending answer, a recording, a sensor reconnecting.
- With `prefers-reduced-motion: reduce`, transitions and animations are switched off, figures change at once and
  the 3D trainer is drawn as a still image.

## Sound

Interface sounds are synthesized with the Web Audio API in `app/renderer/src/sfx/sfx.ts`; the app ships no audio
file. They are short tones on one pentatonic scale, so any two of them sound right together.

| Sound | When |
| --- | --- |
| `tap`, `press`, `toggleOn`, `toggleOff` | Buttons, primary actions, switches (from one listener on the document; `data-sfx` overrides) |
| `next`, `back`, `confirm`, `error` | Setup steps, saved settings, failures |
| `connect`, `notice` | A sensor connects; something needs attention |
| `countdown`, `finish` | The race starts; the race ends |
| `go`, `partial`, `no` | The coach's verdict |
| `alert` | The coach speaks without being asked: two high bells, then the voice 420 ms later |

Rules: quiet by default (volume 40%), one switch and one volume in Settings (`sfxEnabled`, `sfxVolume`), never while
the coach speaks (a sound that is playing is cut when the voice starts), nothing when the window is hidden, and no
error if the computer has no audio output. A sound only confirms what the screen also shows: no information is carried by
sound alone.

## The 3D home trainer

The start screen and first-time setup share an original road bike on a direct-drive trainer.
Build every part in code with [three.js](https://threejs.org). Keep the hardware free of lettering,
logos and distinctive product shapes. Use no downloaded models or textures.

- `three/hardware.ts` defines the mounting points in millimetres. The size 56 frame has a 570 mm stack,
  392 mm reach, 73° head angle, 73.5° seat angle, 72 mm bottom-bracket drop and 410 mm chainstays.
  The studio scales the assembled rig to metres.
- `road.ts` puts a stationary 700 × 30 front tyre in the riser. The rear wheel is removed.
  `trainer.ts` supports the dropouts on the trainer axle above two folding legs and a rear pad.
  The rear three-quarter view exposes the cassette, chain, vented flywheel and carry handle.
- Clear-coated lichen paint separates the frame from the forest stage in both themes. Rubber, anodized
  metal, carbon and the matte shell catch different amounts of studio light. The status lamp stays dim
  when idle, pulses gold while searching and holds green when connected.
- `drive.ts` and `transmission.ts` use one crank angle. Each turn pulls 50 half-inch pitches through
  the 18-tooth cog. The flywheel tracks the cassette and the upper guide pulley reverses direction.
  The 172.5 mm cranks ease toward live cadence or idle at 52 rpm. The pedals hang tail down.
- `shapes.ts` batches indexed geometry by material. Spokes and chain links are instanced.
  `trainerScene.ts` caches shadows from stationary parts and draws a fixed pose for reduced motion.
- `components/TrainerHero.tsx` loads the scene on demand, so three.js stays out of the main bundle. Rendering stops
  when the stage is off screen, the window is hidden or unfocused, and the scene never loads in the race window.
- Without WebGL, the stage keeps `components/TrainerIllustration.tsx`, a flat drawing of the same bike.

## Components and layout

The shadcn/ui components live in `app/renderer/src/components/ui`, restyled with the tokens above; their
configuration is in `components.json`.

| Screen | Layout |
| --- | --- |
| First-time setup | The stage with the nine steps on the left, one step at a time on the right, a summary at the end. |
| Start | The stage with the power profile, then sensors, target distance and the start button; underneath, the pace plan of a race on a known route. |
| Profile | Critical power and W′ reserve, the last 12 weeks of training and recent records, the power curve and best efforts, key terms. |
| In race | A floating window: the relief strip when the course is known, the verdict up front, reserve and power below, shortcuts at the bottom. |
| Review and journal | Advice with its verdict, usefulness ratings, measurements, image to share, Markdown export. |
| Settings | Profile, sensors, the rider's data (backup, restore, erase), coach AI, voice and sounds, with access to diagnostics and to the license texts. |

Below 860 px, the start screen stacks; below 720 px, every section does. Below 520 px, the navigation moves under the application name. The floating window
uses a dedicated layout from 300 px wide.

## Provenance

The layout and form components are adapted from the shadcn/ui registry. [shadcn/ui catalog](https://ui.shadcn.com/docs/components)

Review verdicts and one-off loading states use code from the AffectUI registry, under the MIT license. [Badge](https://www.affectui.com/components/badge) · [Spinner](https://www.affectui.com/components/spinner)

The typeface, the icons and three.js are listed with their licenses in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
The 3D model, the flat drawing and the sounds are original work made for Borduro, under the project's MIT license.
