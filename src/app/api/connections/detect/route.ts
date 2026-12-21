export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { detectStackForDomain } from "@/lib/connectors/detect-stack";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { domain?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const result = await detectStackForDomain(body.domain ?? "");
  return NextResponse.json(result, { status: result.error ? 400 : 200 });
}
