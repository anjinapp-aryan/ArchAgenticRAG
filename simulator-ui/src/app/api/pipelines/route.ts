import { NextResponse } from "next/server";
import { getSimulatorApiUrl } from "@/lib/llm";

export async function GET() {
  try {
    const upstream = await fetch(getSimulatorApiUrl("/api/pipelines"), {
      cache: "no-store",
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    return NextResponse.json(
      { detail: `Simulator API unreachable: ${String(error)}` },
      { status: 502 }
    );
  }
}
