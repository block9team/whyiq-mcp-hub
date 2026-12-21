export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { getDirectOAuthStatusReport } from "@/lib/connectors/oauth-status";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  return NextResponse.json(getDirectOAuthStatusReport(origin));
}
