# Agent instructions for the ArchAgenticRAG web app

## Commands

CI uses npm and `package-lock.json`.

```bash
npm ci
npm run dev
npm run lint
npx tsc --noEmit
npm test            # node:test, tests/*.test.mjs
npm run build
npm run test:e2e    # Playwright on the production build, mocked API
```

## Project Structure

```
src/
├── app/                    # Next.js App Router
│   ├── api/               # API routes
│   ├── components/        # Shared app components
│   ├── playground/        # Five RAG Playground, 2D/3D visualization
│   ├── multi-agent/       # Multi-Agent Lab
│   ├── evaluation/        # Recorded experiment results
│   ├── learn/, credits/
│   ├── experiment/        # Pipeline Lab
│   │   ├── components/    # Experiment-specific components
│   │   ├── types/         # TypeScript types
│   │   └── workers/       # Web Workers
│   ├── stores/            # Zustand stores (experiment/)
│   ├── site.ts            # Name, links, navigation
│   └── globals.css        # Design tokens
├── components/            # shadcn/ui components
│   └── ui/               # Base UI components
└── lib/                  # Utility functions
```

## Code Style Guidelines

### TypeScript
- Use strict mode enabled
- Prefer `interface` over `type` for object definitions
- Use explicit return types for exported functions
- Use `const` for immutable values, `let` only when necessary
- Avoid `any` - use `unknown` with type guards when needed

### Naming Conventions
- Components: PascalCase (e.g., `TextSplittingTab`)
- Functions/variables: camelCase (e.g., `handleClick`, `chunkSize`)
- Event handlers: prefix with `handle` (e.g., `handleSubmit`)
- Constants: UPPER_SNAKE_CASE for true constants
- Types/Interfaces: PascalCase (e.g., `ButtonProps`)

### React Components
- Use functional components with arrow functions
- Use early returns for conditional rendering
- Prefer composition over inheritance
- Keep components focused and single-responsibility
- Use `React.forwardRef` when ref forwarding needed

### Styling (TailwindCSS)
- Always use Tailwind classes; avoid inline styles
- Use `cn()` utility from `@/lib/utils` for conditional classes
- Use `class:` instead of ternary operators when possible
- Follow mobile-first responsive design
- Use theme variables (e.g., `bg-primary`, `text-foreground`)

### Imports
```typescript
// 1. External libraries (React, Next.js)
import * as React from "react"
import { NextRequest, NextResponse } from 'next/server'

// 2. UI components (shadcn)
import { Button } from "@/components/ui/button"

// 3. Local components
import { Header } from "@/app/components/header"

// 4. Utilities/types
import { cn } from "@/lib/utils"
```

### Error Handling
- Use explicit error types with descriptive messages
- Validate inputs at function boundaries
- Throw errors for unrecoverable states with context
- Use early returns to avoid nested conditionals

### Accessibility
- Include `aria-label` on interactive elements
- Add `tabIndex={0}` for keyboard navigation
- Support keyboard events (`onKeyDown`) alongside clicks
- Use semantic HTML elements

### State Management
- Use Zustand for global state (stores in `src/app/stores/`)
- Prefer local state when possible (useState, useReducer)
- Keep state close to where it's used

## Cursor Rules (.cursorrules)

From the project's Cursor configuration:

- Follow user's requirements carefully & to the letter
- First think step-by-step, describe plan in pseudocode
- Confirm, then write code!
- Write correct, best practice, DRY principle code
- Focus on easy readability over performance
- Fully implement all requested functionality
- Leave NO todos, placeholders, or missing pieces
- Include all required imports
- Properly name key components
- Be concise, minimize other prose
- If unsure, say so instead of guessing
- Use early returns whenever possible
- Always use Tailwind classes for styling (avoid CSS/tags)
- Use descriptive variable/function names
- Event functions named with "handle" prefix
- Implement accessibility features (tabindex, aria-label, onClick, onKeyDown)
- Use consts instead of functions (e.g., `const toggle = () =>`)

## Pre-commit Hooks

Husky runs `npm run lint` automatically before each commit.

## Environment Variables

Server only: `SIMULATOR_API_URL`, `PLAYGROUND_API_TOKEN`, `BFF_RATE_LIMIT_RPM`. LLM keys live in the Python backend, never here.

## Tech Stack

- **Framework**: Next.js 15 (App Router), React 19
- **Language**: TypeScript 5+
- **Styling**: TailwindCSS 3.4+
- **UI Components**: shadcn/ui (New York style)
- **State**: Zustand
- **Icons**: Lucide React
- **Package Manager**: npm
- **Linting**: ESLint (Next.js config)

## Key Dependencies

- `@huggingface/transformers` - ML embeddings
- `@langchain/textsplitters` - Text splitting
- `umap-js` - Dimensionality reduction
- `zustand` - State management
- `tailwindcss-animate` - Animations
- `sonner` - Toast notifications

## Notes for Agents

- One dark theme. Use the tokens in `globals.css` and `tailwind.config.ts`, not hex values or `dark:` variants. See `docs/ui-ux/M2_DESIGN_SYSTEM.md`.
- The layout owns the header, `<main>` and the footer. A page renders one `h1` and its content.
- Embeddings run in a web worker in the browser.
- Never show invented data, agent activity or provider status. Demo playback is labeled as simulated.
- Keep `LICENSE` (RAG-Play, MIT) and `/credits`.
