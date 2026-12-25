import { NextResponse } from "next/server";
import { getSimulatorApiUrl } from "@/lib/llm";
import {
  upstreamErrorDetail,
  upstreamErrorStatus,
} from "@/app/playground/helpers";

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON request body." }, { status: 400 });
  }
  try {
    const timeoutSignal = AbortSignal.timeout(190_000);
    const signal =
      typeof AbortSignal.any === "function"
        ? AbortSignal.any([req.signal, timeoutSignal])
        : timeoutSignal;
    const upstream = await fetch(getSimulatorApiUrl("/api/playground/run"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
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
