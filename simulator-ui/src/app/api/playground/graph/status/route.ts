import { NextResponse } from "next/server";
import { getSimulatorApiUrl } from "@/lib/llm";
import {
  upstreamErrorDetail,
  upstreamErrorStatus,
} from "@/app/playground/helpers";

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
  } catch (err) {
    return NextResponse.json(
      { detail: upstreamErrorDetail(err, "Playground API") },
      { status: upstreamErrorStatus(err) }
    );
  }
}
