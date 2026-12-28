/**
 * Chart.js draws on a canvas and cannot read CSS variables, so the chart colours live here,
 * in one place, matching the design tokens in globals.css and tailwind.config.ts.
 */
export const CHART_THEME = {
  /** --primary: the question's links to its top matches. */
  link: "rgba(18, 214, 197, 0.8)",
  /** --info: chunk points. */
  chunk: "rgba(106, 168, 255, 0.75)",
  /** --warning: the question or query point. */
  query: "rgba(245, 185, 66, 0.95)",
  /** --border at low strength: grid lines. */
  grid: "rgba(34, 49, 74, 0.8)",
  /** --subtle: tick labels and legend. */
  text: "#A9B7CB",
  /** --elevated, --foreground, --border: tooltip. */
  tooltipBackground: "#17243A",
  tooltipText: "#F4F7FC",
  tooltipBorder: "#22314A",
};
