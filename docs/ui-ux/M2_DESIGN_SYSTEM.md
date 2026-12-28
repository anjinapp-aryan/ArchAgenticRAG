# M2: Design system

One dark theme. Tokens are in [globals.css](../../simulator-ui/src/app/globals.css) and mapped in [tailwind.config.ts](../../simulator-ui/tailwind.config.ts). Use tokens, never hex values, in components.

## Color

| Token | Value | Use |
|---|---|---|
| `background`, `background-secondary` | #0B1220, #0E1728 | Page, footer |
| `card`, `elevated` | #111C2E, #17243A | Panels, controls and hover |
| `border`, `input` | #22314A, lighter step | Dividers; control outlines, at least 3:1 |
| `foreground`, `subtle`, `muted-foreground` | #F4F7FC, #A9B7CB, about #94A3B8 | Text, by importance |
| `primary` | #12D6C5 | Main action, selection, active step |
| `info`, `neural` | Lighter steps of #398BFF and #9466FF | Links and info, second accent |
| `success`, `warning`, `destructive` | #27C98A, #F5B942, #F06B75 | Status only, always with an icon or text |

Two values differ from the brief. Muted text #71819B reaches 3.9:1 to 4.7:1 on our surfaces, below the 4.5:1 AA minimum on most of them, so a lighter step is used. Blue and violet use lighter steps where they carry text.

Stock Tailwind hues are mapped to these ramps, so older components follow the theme.

## Type

Space Grotesk for headings, Inter for text, JetBrains Mono for values and identifiers. Self-hosted. The smallest size is 12px, except labels inside diagrams and the 3D view (10 to 11px).

## Components

| Need | Use |
|---|---|
| Page title | `PageHeader`, inside `.page-shell` |
| Labeled control | `Field`, `SelectField`, `NumberField` |
| Message | `Notice` with a tone |
| Architecture canvas | `.canvas-grid`, for diagrams only |
| Choosing architectures | `ArchitecturePicker` |

## Motion

Short fades and one slow pulse on a few hero nodes. `prefers-reduced-motion` turns motion off, and diagram playback then moves only by step.

## Rules

- The layout owns header, `main` and footer. Each page has one `h1`.
- Anything that scrolls can be focused and has a name.
- Demo playback is always labeled as simulated.
- State what the backend reports. "Key set" is not the same as "working".
