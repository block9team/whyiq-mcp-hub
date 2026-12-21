export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { createOnboardingPack } from "@/lib/connectors/packs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { domain?: string; agencyName?: string; connectorIds?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const rawIds = Array.isArray(body.connectorIds)
    ? body.connectorIds.filter((x): x is string => typeof x === "string")
    : [];

  try {
    const created = createOnboardingPack({
      ownerUserId: LOCAL_OWNER_ID,
      domain: body.domain ?? "",
      agencyName: body.agencyName,
      connectorIds: rawIds,
    });
    const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
    const packUrl = `${origin}/connect/pack/${encodeURIComponent(created.token)}`;
    return NextResponse.json({
      ok: true,
      packUrl,
      domain: created.domain,
      agencyName: created.agencyName,
      connectorIds: created.connectorIds,
      expiresAt: created.expiresAt,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create onboarding pack." },
      { status: 400 },
    );
  }
}
