import { Bot, Boxes, Layers, Network, Zap } from "lucide-react";
import type { StrategyId } from "./types";

export const STRATEGY_ICONS: Record<StrategyId, React.ComponentType<{ className?: string }>> = {
  naive: Zap,
  advanced: Layers,
  modular: Boxes,
  graph: Network,
  agentic: Bot,
};
