import { NextResponse } from "next/server";
import { getSimulatorApiUrl } from "@/lib/llm";

export async function POST(req: Request) {
  const payload = await req.json();
  const upstream = await fetch(getSimulatorApiUrl("/api/simulate"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status,
    headers: { "Content-Type": "application/json" },
  });
}
