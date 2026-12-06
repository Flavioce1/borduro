# Borduro design system

Colors, typography and shadcn/ui tokens are defined in `app/renderer/src/styles/tokens.css`. The file `app/renderer/src/styles/interface.css` sets the screen layouts and how they adapt to the window width.

## Direction

The application pairs white surfaces with the Forest Glow palette. Headings and figures in Barlow Condensed evoke a bike computer. Barlow is used for body text and controls.

## Colors

| Color | Value | Use |
| --- | --- | --- |
| Forest green | `#0B2D1B` | Text and primary actions |
| Moss green | `#4E7A4A` | Charts, focus and accent of the "yes" verdict |
| Ochre | `#D9A652` | W′ reserve and accent of the "partial" verdict |
| Cream | `#EEF1D6` | Control hover and text on forest green |
| Brick red | `#963726` | Errors and the "no" verdict |

Every verdict is spelled out in words. Missing measurements and sensor status are indicated with text.

## Components and layout

The shadcn/ui components live in `app/renderer/src/components/ui`. Their configuration is in `components.json`. Race modes use Tabs, forms use Field and Input Group, the sensor list uses Item and the journal uses Table. Collapsible expands secondary measurements and the reasoning behind each piece of advice.

| Screen | Layout |
| --- | --- |
| First-time setup | Rides folder up front, optional sensors and server beside it. |
| Start | Mode, sensors, distance and start grouped in one form. The profile summary is the only card on the screen. |
| Profile | Critical power and W′ reserve, best efforts, explanation of the benchmarks. |
| In race | Verdict up front in a floating window. Power, reserve and shortcuts stay visible. |
| Review and journal | Advice, ratings and measurements available after the race. |
| Settings | Profile, sensors and server, with access to diagnostics. |

Below 720 px, sections stack. Below 520 px, the navigation moves under the application name. The floating window uses a dedicated layout from 300 px wide.

## Provenance

The layout and form components are adapted from the shadcn/ui registry. [shadcn/ui catalog](https://ui.shadcn.com/docs/components)

Review verdicts and one-off loading states use code from the AffectUI registry, under the MIT license. [Badge](https://www.affectui.com/components/badge) · [Spinner](https://www.affectui.com/components/spinner)

Visual review relies on ThinkUI's empty, loading, error and overflow states, and on Taste Skill's hierarchy and alignment principles. [ThinkUI Anti-Slop](https://github.com/Dionisselami/thinkui/tree/main/skills/thinkui-anti-slop) · [Taste Skill](https://github.com/Leonxlnx/taste-skill)

The preparation tabs and the live race indicators respond immediately to input and measurements. [Emil Design Engineering](https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng)
