import { NextResponse } from "next/server";
import { isBackendConfigured } from "@/app/config";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      service: "archagenticrag-simulator-ui",
      backendConfigured: isBackendConfigured(),
    },
    { status: 200 }
  );
}
