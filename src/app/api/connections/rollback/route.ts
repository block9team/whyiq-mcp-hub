export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { rollbackConnectionDelivery } from "@/lib/connectors/adapters/delivery-adapters";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { ledgerId?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ledgerId = body.ledgerId?.trim() ?? "";
  if (!ledgerId) {
    return NextResponse.json({ error: "ledgerId is required." }, { status: 400 });
  }

  const result = await rollbackConnectionDelivery(LOCAL_OWNER_ID, ledgerId);
  if (!result.ok) {
    return NextResponse.json(result, { status: result.status === "not_found" ? 404 : 400 });
  }
  return NextResponse.json(result);
}
