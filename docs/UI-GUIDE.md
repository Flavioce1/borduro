# UI/UX guide: avoiding generic AI-generated design

## Principle
Decide before drawing: the real content of each screen, one priority per screen, the type scale, the spacing and radius system. Only then generate the interface.

## Recommended libraries
A single web interface in TypeScript, packaged in Electron (identical on Mac and Windows).
- Unstyled components (accessible, while keeping full control of the look): Radix Primitives, React Aria (Adobe), Base UI, Ark UI, Headless UI.
- shadcn/ui: components copied into the repository (so they can be edited), built on Radix or Base UI with Tailwind. Use it as a code base, not as the final look: its defaults are the style everyone recognizes.
- Proposed starting stack: React + Vite + Tailwind + Radix Primitives, with our own tokens.

## Signs of "AI slop" to ban
- Default violet or indigo, violet-to-blue gradients.
- Inter as a display font, or any font chosen without a reason.
- Rounded cards everywhere (rounded-2xl), soft shadows, identical thin borders.
- Large icons in a circle above every heading.
- Dark mode with neon and glows as a crutch.
- Cream editorial style with serifs on autopilot.
- Generic copy: "John Doe", "Lorem ipsum", "Boost your performance".
- Three feature columns with one icon each.

## What we do instead
- A deliberate visual direction tied to the use case: read at a glance, under full effort, in a small window.
- "In race" screen: one dominant figure (the verdict), a second level (W′ reserve, power), everything else hidden. Strong contrast, zero decoration.
- Real data and real copy in every mockup (e.g. "Attack possible: 160 s at 300 W"), no placeholder text.
- One typeface chosen for its figures and its width axis (Archivo: condensed tabular numerals for measurements, a wide cut for titles), not a default.
- Signal colors reserved for meaning: green sustainable, amber partial, red no, gold for the W′ reserve. Nothing else uses these colors.
- Shape follows the role of the element, not one radius for everything: 10 px controls, 18 px panels, 22 px for the stage. Two levels of elevation, with shadows tinted by the palette.
- One theatrical place, the stage with the 3D home trainer, and calm screens around it. The trainer never appears in the race window.
- Accessibility: strong contrast (WCAG AA in both themes), large targets, keyboard navigation with a visible focus ring, no information carried by color alone.
- Windows compatible: no native macOS controls.

## Motion
- Motion answers an action or a change of state: a step sliding in, the verdict landing, the theme cross-fading. One entrance per screen, not one per element.
- Short and interruptible: 120 to 560 ms, with the easings and durations of `tokens.css`. Movement uses `transform` and `opacity`.
- `prefers-reduced-motion: reduce` switches transitions and animations off; figures change at once and the 3D trainer is a still image.
- In the race window, only what is in progress loops: a pending answer, a recording, a sensor reconnecting.

## Sound
- Interface sounds are synthesized in the app (Web Audio); no audio file ships with it.
- Quiet by default, with a switch and a volume in **Settings → Interface sounds**, and in the first-time setup.
- A sound never plays while the coach speaks: the voice always wins. Without audio output, nothing happens and nothing fails.
- A sound confirms something the screen also shows (a verdict, a connected sensor, the start of the race). No information is carried by sound alone.

## A note on the mockups (docs/mockups)
They were used to validate the screen structure, before the visual design. They use Inter, a standard dark theme (background #0F1115, blue accent #5B9DFF) and generic panels: defaults that the application replaced. The current design, in light and dark themes, is described in [the design system](DESIGN-SYSTEM.md).

## Sources
- https://github.com/Laith0003/ux-skill/wiki/Anti-AI-slop-ban-list
- https://uxdesign.cc/how-to-de-slopify-your-designs-4c40c57c1dc9
- https://world.hey.com/kostac/spot-the-slop-a-ui-designer-s-guide-to-fixing-ai-defaults-4c448c9c
- https://www.mintlify.com/pbakaus/impeccable/concepts/anti-patterns
- https://blog.logrocket.com/headless-ui-alternatives-radix-primitives-react-aria-ark-ui
- https://builder.io/blog/react-component-libraries-2026
- https://www.untitledui.com/blog/shadcn-alternatives
