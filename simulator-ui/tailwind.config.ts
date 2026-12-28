import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

/** `hsl(var(--token) / alpha)` keeps opacity modifiers such as `bg-primary/10` working. */
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`;

/*
 * Brand ramps. They replace Tailwind's stock hues, so the existing visualization code
 * (`bg-slate-950`, `text-cyan-300`, `border-purple-500`, ...) lands on the ArchAgenticRAG
 * palette without per-file edits. Documented in docs/ui-ux/M2_DESIGN_SYSTEM.md.
 */
const navy = {
  50: "#F4F7FC", 100: "#E3EAF5", 200: "#CBD6E6", 300: "#A9B7CB", 400: "#8A99B2",
  500: "#71819B", 600: "#4A5F82", 700: "#2D3F5C", 800: "#1B2A42", 900: "#111C2E", 950: "#0B1220",
};
const teal = {
  50: "#E8FFFC", 100: "#C5FDF6", 200: "#93F8EC", 300: "#5CEFE0", 400: "#2FE3D2",
  500: "#12D6C5", 600: "#0BAA9D", 700: "#0C837A", 800: "#0D5F5A", 900: "#0D433F", 950: "#062725",
};
const electric = {
  50: "#EDF4FF", 100: "#D6E6FF", 200: "#B3D1FF", 300: "#8DBBFF", 400: "#6AA8FF",
  500: "#398BFF", 600: "#1F6FE5", 700: "#1A57B5", 800: "#174382", 900: "#142F58", 950: "#0D1C36",
};
const violet = {
  50: "#F5F1FF", 100: "#E9E0FF", 200: "#D6C6FF", 300: "#C3AEFF", 400: "#B196FF",
  500: "#9466FF", 600: "#7A47EB", 700: "#6034BD", 800: "#47298A", 900: "#301E5C", 950: "#1C1238",
};
const success = {
  50: "#E9FBF4", 100: "#CBF5E3", 200: "#9CEBCA", 300: "#6BDFB0", 400: "#45D49B",
  500: "#27C98A", 600: "#1E9F6D", 700: "#197B56", 800: "#165A41", 900: "#123F2F", 950: "#0A251C",
};
const warning = {
  50: "#FFF9EB", 100: "#FEF0CB", 200: "#FCE29B", 300: "#F9D36F", 400: "#F7C656",
  500: "#F5B942", 600: "#CC9226", 700: "#9C6D1B", 800: "#6E4D16", 900: "#4A3512", 950: "#2A1F0C",
};
const danger = {
  50: "#FEF0F1", 100: "#FCDADD", 200: "#F9B8BD", 300: "#F6979E", 400: "#F3808A",
  500: "#F06B75", 600: "#D44652", 700: "#A6343F", 800: "#76272F", 900: "#4E1D24", 950: "#2C1116",
};

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    container: { center: true, padding: { DEFAULT: "1rem", sm: "1.5rem", lg: "2rem" }, screens: { "2xl": "80rem" } },
    extend: {
      colors: {
        slate: navy,
        gray: navy,
        zinc: navy,
        cyan: teal,
        teal,
        sky: electric,
        blue: electric,
        indigo: electric,
        violet,
        purple: violet,
        fuchsia: violet,
        emerald: success,
        green: success,
        amber: warning,
        yellow: warning,
        red: danger,
        rose: danger,
        background: { DEFAULT: token("background"), secondary: token("background-secondary") },
        foreground: token("foreground"),
        card: { DEFAULT: token("card"), foreground: token("card-foreground") },
        elevated: token("elevated"),
        popover: { DEFAULT: token("popover"), foreground: token("popover-foreground") },
        primary: { DEFAULT: token("primary"), foreground: token("primary-foreground") },
        secondary: { DEFAULT: token("secondary"), foreground: token("secondary-foreground") },
        muted: { DEFAULT: token("muted"), foreground: token("muted-foreground") },
        accent: { DEFAULT: token("accent"), foreground: token("accent-foreground") },
        destructive: { DEFAULT: token("destructive"), foreground: token("destructive-foreground") },
        success: token("success"),
        warning: token("warning"),
        info: token("info"),
        neural: token("neural"),
        subtle: token("subtle"),
        border: token("border"),
        input: token("input"),
        ring: token("ring"),
        chart: {
          "1": token("chart-1"), "2": token("chart-2"), "3": token("chart-3"),
          "4": token("chart-4"), "5": token("chart-5"),
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        display: ["var(--font-space-grotesk)", "var(--font-inter)", "sans-serif"],
        mono: ["var(--font-jetbrains-mono)", "ui-monospace", "monospace"],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      boxShadow: {
        raised: "0 1px 0 0 hsl(var(--foreground) / 0.04) inset, 0 8px 24px -12px rgb(0 0 0 / 0.55)",
        overlay: "0 24px 64px -16px rgb(0 0 0 / 0.7)",
      },
      transitionDuration: { fast: "120ms", base: "200ms", slow: "360ms" },
      keyframes: {
        "rise-in": { from: { opacity: "0", transform: "translateY(8px)" }, to: { opacity: "1", transform: "none" } },
        "node-pulse": { "0%, 100%": { opacity: "0.55" }, "50%": { opacity: "1" } },
        "grow-x": { from: { transform: "scaleX(0)" }, to: { transform: "scaleX(1)" } },
      },
      animation: {
        "rise-in": "rise-in 360ms ease-out both",
        "node-pulse": "node-pulse 5s ease-in-out infinite",
        "grow-x": "grow-x 480ms ease-out both",
      },
    },
  },
  plugins: [tailwindcssAnimate],
};
export default config;
