import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

// Tool-level OAuth challenges make ChatGPT request explicit additional consent.
// Never change an existing token or invitation grant to bypass missing scopes.
export function micrositeAuthorizationRequired(origin: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: 'Reconnect TranterGrey and approve microsite publishing permission to continue. Teammates need a fresh invitation code if their previous code has already been used.' }],
    _meta: { 'mcp/www_authenticate': [
      `Bearer error="insufficient_scope", error_description="Microsite publishing permission is required", scope="tg:personal microsites:manage", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    ] },
  };
}
