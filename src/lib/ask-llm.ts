export async function askHubLlm(input: {
  question: string;
  contextLines: string[];
}): Promise<{ ok: boolean; answer: string; modelLabel: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, answer: "", modelLabel: "" };
  }

  const prompt = [
    "You are a concise, grounded analytics assistant inside a standalone Visual MCP & Connections Hub.",
    "Only use the facts provided in the Live Workspace Truth Summary below. Never invent metrics, customer names, prices, or traffic.",
    "Never use em dashes. Respect the Bright Line: WhyIQ AI Radar measures weekly visibility (never real-time); WhyIQ Page Scanner predicts CTA Pull out of 100 (never %).",
    "",
    "[Live Workspace Truth Summary]",
    ...input.contextLines,
    "",
    `User question: ${input.question}`,
  ].join("\n");

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
        }),
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!res.ok) return { ok: false, answer: "", modelLabel: "" };
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts?.[0]?.text ?? "")
      .replace(/\u2014/g, " - ")
      .trim();
    if (!text) return { ok: false, answer: "", modelLabel: "" };
    return { ok: true, answer: text, modelLabel: "Gemini 2.5 Flash (BYOK key)" };
  } catch {
    return { ok: false, answer: "", modelLabel: "" };
  }
}
