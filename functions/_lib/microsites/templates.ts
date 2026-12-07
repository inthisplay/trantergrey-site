import type { ApiActor } from '../internal-api';
import { MicrositeError } from './commands';
import { pitchTemplates, pitchTemplatePrompt, pitchTemplateDesignRules, pitchTemplateFormatRules, type PitchTemplate } from '../../../lib/pitch-templates';

export const pitchTemplateIds = ['microsite', 'slides', 'timeline', 'wiki'] as const;
function permit(actor: ApiActor) {
  if (!actor.scopes.has('pages:read')) throw new MicrositeError('Permission denied.', 403);
}
function summary(template: PitchTemplate) {
  const base = `https://trantergrey.com/pitch-templates/${template.id}/`;
  return { id: template.id, name: template.name, description: template.description, previewUrl: base, thumbnailUrl: base + 'thumbnail.svg' };
}
export function listPitchTemplates(actor: ApiActor) {
  permit(actor);
  return { templates: pitchTemplates.map(summary), total: pitchTemplates.length,
    notice: 'Design and structure only. Preview content is generic filler. Select a template to retrieve the full starter prompt and design rules; selection does not create or publish a proposal.' };
}
export function getPitchTemplate(actor: ApiActor, templateId: string) {
  permit(actor);
  const template = pitchTemplates.find(template => template.id === templateId);
  if (!template) throw new MicrositeError('Unknown template. Choose microsite, slides, timeline or wiki.', 404);
  return { template: { ...summary(template), structure: template.structure,
    designRules: [...pitchTemplateDesignRules], formatRules: [...pitchTemplateFormatRules[template.id]], prompt: pitchTemplatePrompt(template) } };
}
