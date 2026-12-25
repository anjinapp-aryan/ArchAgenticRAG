import { NextResponse } from "next/server";
import { getSimulatorApiUrl } from "@/lib/llm";
import {
  buildDirectChatUpstreamPayload,
  buildUseChatUpstreamPayload,
  extractChatQuery,
  formatVercelDataStreamText,
  upstreamErrorDetail,
  upstreamErrorStatus,
} from "@/app/playground/helpers";

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const extracted = extractChatQuery(payload);
  if (!extracted.ok) {
    return NextResponse.json({ detail: extracted.error }, { status: 400 });
  }

  const upstreamBody = extracted.isUseChat
    ? buildUseChatUpstreamPayload(
        payload as Record<string, unknown>,
        extracted.query
      )
    : buildDirectChatUpstreamPayload(
        payload as Record<string, unknown>,
        extracted.query
      );

  try {
    const upstream = await fetch(getSimulatorApiUrl("/api/simulate"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.timeout(45_000),
    });

    const text = await upstream.text();
    const contentType =
      upstream.headers.get("content-type") || "application/json";

    if (extracted.isUseChat && upstream.ok) {
      let answer: string | null = null;
      try {
        const data = JSON.parse(text) as Record<string, unknown>;
        if (typeof data.answer === "string") {
          answer = data.answer;
        }
      } catch {
        answer = null;
      }
      if (answer === null) {
        return NextResponse.json(
          { detail: "Simulator API returned an unexpected response format." },
          { status: 502 }
        );
      }
      return new NextResponse(formatVercelDataStreamText(answer), {
        status: upstream.status,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Vercel-AI-Data-Stream": "v1",
        },
      });
    }

    return new NextResponse(text, {
      status: upstream.status,
      headers: { "Content-Type": contentType },
    });
  } catch (err) {
    return NextResponse.json(
      { detail: upstreamErrorDetail(err, "Simulator API") },
      { status: upstreamErrorStatus(err) }
    );
  }
}
