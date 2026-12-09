import { isolatedPitchOrigin } from '../../../lib/pitch-sandbox';
import type { AdminEnvironment } from '../admin';
import { MicrositeError } from './commands';
export function micrositeEnvironment(env: AdminEnvironment, sessionId?: string) {
  if (!env.MICROSITE_DATA || !env.MICROSITE_FILES || !env.MICROSITE_CONTENT_ORIGIN) throw new MicrositeError('Microsite storage is not configured.');
  if (!isolatedPitchOrigin('https://trantergrey.com', env.MICROSITE_CONTENT_ORIGIN)) throw new MicrositeError('Microsite content requires a separate origin.');
  return { MICROSITE_DATA: env.MICROSITE_DATA, MICROSITE_FILES: env.MICROSITE_FILES, TG_DATA: env.TG_DATA,
    MICROSITE_ORIGIN: 'https://trantergrey.com', CONTENT_ORIGIN: env.MICROSITE_CONTENT_ORIGIN,
    PREVIEW_SESSION_ID: sessionId, DESIGN_ASSETS: env.DESIGN_ASSETS };
}
