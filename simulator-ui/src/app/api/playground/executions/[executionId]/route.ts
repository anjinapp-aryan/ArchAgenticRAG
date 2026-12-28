import { NextResponse } from "next/server";
import { checkBffRateLimit, proxyBackendResponse } from "@/lib/bff-security";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const EXECUTION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export async function GET(
  req: Request,
  context: { params: Promise<{ executionId: string }> }
) {
  const rateLimitError = checkBffRateLimit(req, "playground-executions", 60);
  if (rateLimitError) return rateLimitError;

  const { executionId: rawExecutionId } = await context.params;
  const executionId = (rawExecutionId ?? "").trim();
  if (!EXECUTION_ID_RE.test(executionId)) {
    return NextResponse.json(
      { detail: "Invalid execution identifier." },
      { status: 400 }
    );
  }

  return proxyBackendResponse(
    `/api/playground/executions/${encodeURIComponent(executionId)}`,
    {
      method: "GET",
      reqSignal: req.signal,
    },
    30_000,
    "Playground API"
  );
}
