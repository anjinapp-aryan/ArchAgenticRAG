import { NextResponse } from "next/server";
import { getSimulatorApiUrl } from "@/lib/llm";

export async function GET() {
  try {
    const upstream = await fetch(getSimulatorApiUrl("/api/playground/graph/status"), {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("content-type") || "application/json" },
    });
  } catch {
    return NextResponse.json(
      { detail: "Playground API is unreachable or timed out." },
      { status: 502 }
    );
  }
}
