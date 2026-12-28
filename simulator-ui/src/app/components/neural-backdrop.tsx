import { cn } from "@/lib/utils";

interface Point {
  x: number;
  y: number;
  r: number;
  hue: "primary" | "neural";
}

const WIDTH = 1200;
const HEIGHT = 640;
const NODE_COUNT = 84;
const LINK_DISTANCE = 150;

/** Small seeded generator, so server and client render the same picture. */
const createRandom = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

const buildNetwork = () => {
  const random = createRandom(2718);
  const points: Point[] = [];
  // Best-candidate sampling spreads nodes evenly without a visible grid.
  while (points.length < NODE_COUNT) {
    let best = { x: 0, y: 0, gap: -1 };
    for (let i = 0; i < 6; i += 1) {
      const x = random() * WIDTH;
      const y = random() * HEIGHT;
      const gap = Math.min(...points.map((p) => Math.hypot(p.x - x, p.y - y)), Infinity);
      if (gap > best.gap) best = { x, y, gap };
    }
    const isRight = best.x / WIDTH + (random() - 0.5) * 0.35 > 0.6;
    points.push({
      x: Math.round(best.x),
      y: Math.round(best.y),
      r: Math.round((1.8 + random() ** 3 * 5) * 10) / 10,
      hue: isRight ? "neural" : "primary",
    });
  }
  const links = points.flatMap((a, i) =>
    points.slice(i + 1).flatMap((b) => {
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > LINK_DISTANCE) return [];
      return [{ a, b, opacity: Math.round((1 - distance / LINK_DISTANCE) * 60 + 10) / 100 }];
    })
  );
  return { points, links };
};

const NETWORK = buildNetwork();

/** Static vector artwork for the home page. Only a few nodes breathe, and not with reduced motion. */
export function NeuralBackdrop({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 h-full w-full", className)}
    >
      {NETWORK.links.map(({ a, b, opacity }) => (
        <line
          key={`${a.x}-${a.y}-${b.x}-${b.y}`}
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          stroke={`hsl(var(--${a.hue}))`}
          strokeOpacity={opacity}
        />
      ))}
      {NETWORK.points.map((point, index) => (
        <circle
          key={`${point.x}-${point.y}`}
          cx={point.x}
          cy={point.y}
          r={point.r}
          fill={`hsl(var(--${point.hue}))`}
          className={index % 6 === 0 ? "animate-node-pulse" : undefined}
          style={index % 6 === 0 ? { animationDelay: `${index * 130}ms` } : { opacity: 0.8 }}
        />
      ))}
    </svg>
  );
}
