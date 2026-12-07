import { type AdminEnvironment } from '../../_lib/admin';
import { requireAccessOwner } from '../../_lib/access-owner';
import { manageTeamMember, TeamDirectoryError } from '../../_lib/team-directory';

type Context = { request: Request; env: AdminEnvironment };
type TeamMemberRow = { active: number; email: string; nickname: string; createdAt: string; updatedAt: string };
const accessOwnerEmail = 'tyler@trantergrey.com';

async function teamAdminResponse(request: Request, env: AdminEnvironment) {
  const denied = await requireAccessOwner(request, env);
  return { denied, allowed: !denied };
}

function normalizeEmail(value: unknown) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@trantergrey\.com$/.test(email) ? email : '';
}

function normalizeNickname(value: unknown) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, 80);
}

export async function onRequestGet({ request, env }: Context): Promise<Response> {
  const access = await teamAdminResponse(request, env); if (access.denied) return access.denied;
  if (new URL(request.url).searchParams.get('permission-check') === '1') return Response.json({ allowed: access.allowed }, { headers: { 'Cache-Control': 'private, no-store' } });
  const members = await env.TG_DATA.prepare('SELECT d.email, d.nickname, d.created_at AS createdAt, d.updated_at AS updatedAt, COALESCE(a.active,0) AS active FROM admin_team_directory d LEFT JOIN team_access a ON a.email=d.email ORDER BY nickname COLLATE NOCASE, d.email COLLATE NOCASE').all<TeamMemberRow>();
  const rawOffset = new URL(request.url).searchParams.get('archivedOffset') || '0';
  if (!/^\d+$/.test(rawOffset) || !Number.isSafeInteger(Number(rawOffset))) return Response.json({error:'Invalid archived offset.'},{status:400});
  const archivedOffset=Number(rawOffset), archivedLimit=100;
  const archived = await env.TG_DATA.prepare('SELECT email,nickname,created_at AS createdAt,updated_at AS updatedAt,0 AS active FROM admin_team_directory_archive ORDER BY nickname COLLATE NOCASE,email LIMIT ? OFFSET ?').bind(archivedLimit,archivedOffset).all<TeamMemberRow>();
  const total = await env.TG_DATA.prepare('SELECT COUNT(*) AS total FROM admin_team_directory_archive').first<{total:number}>();
  const archivedTotal=total?.total || 0;
  return Response.json({ members: members.results, archivedMembers: archived.results, archivedTotal, archivedOffset, archivedLimit, nextArchivedOffset:archivedOffset+archivedLimit<archivedTotal?archivedOffset+archivedLimit:null }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  const access = await teamAdminResponse(request, env); if (access.denied) return access.denied;
  const body = await request.json().catch(() => null) as { email?: unknown; nickname?: unknown; expectedUpdatedAt?: unknown } | null;
  const email = normalizeEmail(body?.email);
  const nickname = normalizeNickname(body?.nickname);
  if (!email || !nickname) return Response.json({ error: 'Enter a TranterGrey email and a nickname up to 80 characters.' }, { status: 400 });
  if (await env.TG_DATA.prepare('SELECT email FROM admin_team_directory_archive WHERE email=?').bind(email).first()) return Response.json({ error: 'Restore this teammate from Archived members before editing.' }, {status:409});
  const now = new Date().toISOString();
  if (body?.expectedUpdatedAt !== undefined && typeof body.expectedUpdatedAt !== 'string') return Response.json({error:'Use the current member revision.'},{status:400});
  const member = await env.TG_DATA.prepare(`INSERT INTO admin_team_directory (email, nickname, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET nickname = excluded.nickname, updated_at = excluded.updated_at
    WHERE ? IS NULL OR admin_team_directory.updated_at=? RETURNING email,nickname,created_at AS createdAt,updated_at AS updatedAt`)
    .bind(email, nickname, now, now, body?.expectedUpdatedAt ?? null, body?.expectedUpdatedAt ?? null).first<{email:string;nickname:string;createdAt:string;updatedAt:string}>();
  if (!member) return Response.json({error:'This teammate changed. Refresh before saving.'},{status:409});
  await env.TG_DATA.prepare('INSERT INTO team_access(email,active,updated_at) VALUES(?,1,?) ON CONFLICT(email) DO NOTHING').bind(email,now).run();
  const accessState=await env.TG_DATA.prepare('SELECT active FROM team_access WHERE email=?').bind(email).first<{active:number}>();
  return Response.json({ member: { ...member, active: accessState?.active || 0 } });
}

export async function onRequestPatch({ request, env }: Context): Promise<Response> {
  const access=await teamAdminResponse(request,env);if(access.denied)return access.denied;
  const body=await request.json().catch(()=>null), email=normalizeEmail(body?.email);
  if (email && ['archive','restore','delete','sign-out'].includes(body?.action)) {
    try {
      await manageTeamMember(env,{email,action:body.action,requestId:body.requestId || '',expectedUpdatedAt:body.expectedUpdatedAt || ''});
      return Response.json({ok:true});
    } catch(error) {
      if(error instanceof TeamDirectoryError) return Response.json({error:error.message},{status:error.status});
      throw error;
    }
  }
  if(!email || typeof body?.active!=='boolean')return Response.json({error:'Choose a teammate and access state.'},{status:400});
  if(email===accessOwnerEmail && !body.active)return Response.json({error:'The owner cannot disable their own access.'},{status:400});
  if(!await env.TG_DATA.prepare('SELECT email FROM admin_team_directory WHERE email=?').bind(email).first())return Response.json({error:'Teammate not found.'},{status:404});
  const now=new Date().toISOString();
  if(!body.active) {
    if(!env.MCP_AUTH)return Response.json({error:'Connection storage is unavailable. Access was not changed.'},{status:503});
    await env.MCP_AUTH.batch([
      env.MCP_AUTH.prepare('UPDATE mcp_invitations SET revoked_at=COALESCE(revoked_at,?) WHERE lower(email)=?').bind(now,email),
      env.MCP_AUTH.prepare("DELETE FROM oauth_records WHERE kind IN ('session','code') AND json_extract(data,'$.invitationId') IN (SELECT id FROM mcp_invitations WHERE lower(email)=?)").bind(email),
    ]);
  }
  await env.TG_DATA.batch([
    env.TG_DATA.prepare('INSERT INTO team_access(email,active,updated_at) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET active=excluded.active,updated_at=excluded.updated_at').bind(email,body.active?1:0,now),
    ...(!body.active?[env.TG_DATA.prepare('DELETE FROM admin_sessions WHERE lower(user_email)=?').bind(email)]:[]),
  ]);
  return Response.json({ok:true});
}
