import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiActor } from '../internal-api';
import { z } from 'zod';
import { enforceRateLimit, recordIntegrationEvent } from '../integration-health';
import { MicrositeError, type Storage } from './commands';
import { micrositeAuthorizationRequired } from './authorization';
import { listPitchTemplates, getPitchTemplate, pitchTemplateIds } from './templates';
import { registerPitchTemplateWidget, pitchTemplateWidgetUri } from './template-widget';

export function registerPitchTemplateTools(server: McpServer, env: Storage, actor: ApiActor, mcpOrigin: string) {
  registerPitchTemplateWidget(server);
  const meta = { securitySchemes: [{ type: 'oauth2', scopes: ['tg:personal', 'microsites:manage'] }] };
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  async function run(name: string, templateId?: string) {
    try {
      const limited = await enforceRateLimit({ TG_DATA: env.TG_DATA ?? env.MICROSITE_DATA }, 'mcp', 'microsites', actor.id, 300);
      if (limited) throw new MicrositeError('Too many requests. Wait before retrying.', 429);
      if (templateId !== undefined) {
        const result = getPitchTemplate(actor, templateId);
        return { content: [{ type: 'text' as const, text: result.template.prompt }], structuredContent: result };
      }
      const result = listPitchTemplates(actor);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      const denied = error instanceof MicrositeError && error.status === 403;
      await recordIntegrationEvent({ TG_DATA: env.TG_DATA ?? env.MICROSITE_DATA }, 'mcp', name, denied ? 'auth_rejected' : error instanceof MicrositeError && error.status === 429 ? 'rate_limited' : 'server_error', denied ? 403 : error instanceof MicrositeError ? error.status : 500);
      if (denied) return micrositeAuthorizationRequired(mcpOrigin);
      return { isError: true, content: [{ type: 'text' as const, text: error instanceof MicrositeError ? error.message : 'Unable to load Pitch Page templates.' }] };
    }
  }
  server.registerTool('list_pitch_templates', {
    title: 'Show Pitch Page templates',
    description: 'Show the four TG Pitch Pages proposal formats INLINE in a tabbed ChatGPT app with original template thumbnails and interactive previews: standard microsite, slide deck, continuous timeline and continuous wiki. Use when asked to show, browse or choose templates before starting a brief. Use this tool rather than recreating a gallery. Selection retrieves the exact full starter prompt and design rules using get_pitch_template. Does not create, edit or publish any page. If the app is unavailable, present the returned names, descriptions and preview links.',
    inputSchema: {}, annotations, _meta: { ...meta, ui: { resourceUri: pitchTemplateWidgetUri }, 'openai/outputTemplate': pitchTemplateWidgetUri },
  }, async () => run('list_pitch_templates'));
  server.registerTool('get_pitch_template', {
    title: 'Use a Pitch Page template',
    description: 'Retrieve the FULL current starter prompt, shared design rules and format-specific rules for an exact TG Pitch Pages proposal template. For requests like "use the timeline template" call this with timeline; slide deck=slides, standard microsite=microsite, wiki=wiki. Follow the returned prompt to collect a NEW brief and preserve this selected format. Do not substitute the old five-image design-direction gallery for a selected format. All preview content is filler; the new proposal uses new supplied data and branding. Read-only: does not create a draft or authorize publication.',
    inputSchema: { templateId: z.enum(pitchTemplateIds) }, annotations, _meta: meta,
  }, async ({ templateId }) => run('get_pitch_template', templateId));
}
