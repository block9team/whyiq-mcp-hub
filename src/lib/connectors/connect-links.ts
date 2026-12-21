// Zero-install deep-link and CLI builders for connecting AI clients to the MCP Hub.

function encodeBase64Utf8(value: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(value, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Builds a 1-click Cursor MCP install deep link using base64-encoded JSON config.
 */
export function buildCursorDeepLink(mcpUrl: string, serverName = "whyiq-hub"): string {
  const config = JSON.stringify({ url: mcpUrl });
  const encodedConfig = encodeBase64Utf8(config);
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(serverName)}&config=${encodeURIComponent(encodedConfig)}`;
}

/**
 * Builds a 1-click VS Code MCP install deep link using URI-encoded JSON payload.
 */
export function buildVsCodeDeepLink(mcpUrl: string, serverName = "whyiq-hub"): string {
  const payload = JSON.stringify({ name: serverName, type: "http", url: mcpUrl });
  return `vscode:mcp/install?${encodeURIComponent(payload)}`;
}

/**
 * Builds the 1-line Claude Code HTTP MCP registration command.
 */
export function buildClaudeCodeCommand(mcpUrl: string, serverName = "whyiq-hub"): string {
  return `claude mcp add --transport http ${serverName} ${mcpUrl}`;
}
