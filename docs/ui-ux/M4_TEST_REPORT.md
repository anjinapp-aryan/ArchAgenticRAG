# M4: Test report

Run on 2026-12-28 on Windows, on the final working tree of `feature/archRagUIUXImprove`.

| Category | Status | Result |
|---|---|---|
| Python offline suite | PASS | 680 passed (151 playground, 529 other) |
| Frozen artifacts (`guard.py verify`) | PASS | 14 OK, 0 mismatch |
| Python integration (Qdrant) | BLOCKED | Docker is not running on this machine |
| Python live (real LLM providers) | NOT RUN | Would use provider quota |
| Web app unit tests | PASS | 107 of 107 |
| Type check, lint, production build | PASS | The build prints one known warning from `onnxruntime-web` |
| Browser tests (Playwright, production build) | PASS | 14 of 14, playground API mocked with recorded responses |
| `npm audit` | PASS | 0 vulnerabilities |
| Docker image build | NOT RUN | Docker is not running |

## What the browser tests cover

- Ten pages at 1440, 1180, 820 and 390 pixels: no horizontal overflow, one `h1`, no axe violation for WCAG 2.0, 2.1 and 2.2 A and AA.
- All five architectures run and show an answer. The provider switch is visible, and the result view passes axe.
- Compare sends exactly the selected architectures.
- A backend without keys shows a clear warning.
- The phone menu works from the keyboard.
- Home links, footer text and repository link.

## End-to-end check with stub providers

The real backend ran locally against two stub LLM servers: Gemini always answered 429, Groq answered normally. All five architectures, a four-way comparison and a multi-agent run completed through the browser. Groq answered every call and the page said so. No real key was used.

## Limits of this evidence

- axe finds only part of all accessibility problems. No screen reader was used.
- Browser tests ran in Chrome only.
- The 3D view was checked at two widths. In development mode only, React logs a message from the Drei label component when labels are removed; the production build logs nothing.
- Browser tests are not part of CI.
