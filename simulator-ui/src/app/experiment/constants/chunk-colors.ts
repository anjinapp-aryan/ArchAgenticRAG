/**
 * Translucent tints for chunk highlights, readable with the normal light text on the dark
 * surface. Chunks are also told apart by their index label and a left border, so colour is
 * never the only cue. Classes are written out in full so Tailwind can find them.
 */
export const CHUNK_COLORS = [
  { bg: "bg-teal-400/15", border: "border-teal-400/60" },
  { bg: "bg-blue-400/15", border: "border-blue-400/60" },
  { bg: "bg-violet-400/15", border: "border-violet-400/60" },
  { bg: "bg-amber-400/15", border: "border-amber-400/60" },
  { bg: "bg-emerald-400/15", border: "border-emerald-400/60" },
  { bg: "bg-red-400/15", border: "border-red-400/60" },
] as const;

export type ChunkColorKey = number;

export type ChunkColor = (typeof CHUNK_COLORS)[number];

export function getChunkColor(index: number): ChunkColor {
  return CHUNK_COLORS[index % CHUNK_COLORS.length];
}

export function getParentGroupColor(parentIndex: number): ChunkColor {
  return getChunkColor(parentIndex);
}
