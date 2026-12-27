import { proxyAguiStreamPost } from "@/lib/bff-security";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return proxyAguiStreamPost(req, {
    backendPath: "/api/playground/agents/stream",
    rateLimitBucket: "playground-agents-stream",
    rateLimitPerMin: 20,
    timeoutMs: 285_000,
  });
}
