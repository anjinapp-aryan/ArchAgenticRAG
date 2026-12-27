import { proxyAguiStreamPost } from "@/lib/bff-security";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return proxyAguiStreamPost(req, {
    backendPath: "/api/playground/tools/stream",
    rateLimitBucket: "playground-tools-stream",
    rateLimitPerMin: 20,
    timeoutMs: 190_000,
  });
}
