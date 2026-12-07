import type { AdminEnvironment } from './admin';

export class TeamDirectoryError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
type Command = { email: string; action: 'archive' | 'restore' | 'delete' | 'sign-out'; requestId: string; expectedUpdatedAt: string };
// Owner-only adapters must authenticate before calling this command.
export async function manageTeamMember(env: AdminEnvironment, input: Command) {
  const { email, action, requestId, expectedUpdatedAt } = input;
  if (email === 'tyler@trantergrey.com') throw new TeamDirectoryError('The owner cannot archive, delete or sign out their own account here.');
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) || typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt || expectedUpdatedAt.length > 128) throw new TeamDirectoryError('A request ID and current member revision are required.');
  const previous = await env.TG_DATA.prepare('SELECT email,action,expected_updated_at FROM team_directory_commands WHERE request_id=?').bind(requestId).first<{ email: string; action: string; expected_updated_at: string }>();
  if (previous) {
    if (previous.email !== email || previous.action !== action || previous.expected_updated_at !== expectedUpdatedAt) throw new TeamDirectoryError('This request ID was already used for another change.', 409);
    return;
  }
  let table = action === 'restore' ? 'admin_team_directory_archive' : 'admin_team_directory';
  let member = await env.TG_DATA.prepare(`SELECT email,nickname,created_at,updated_at FROM ${table} WHERE email=?`).bind(email).first<{ email: string; nickname: string; created_at: string; updated_at: string }>();
  // Archived entries may also be permanently removed from the directory.
  if (!member && action === 'delete') {
    table = 'admin_team_directory_archive';
    member = await env.TG_DATA.prepare(`SELECT email,nickname,created_at,updated_at FROM ${table} WHERE email=?`).bind(email).first<{ email: string; nickname: string; created_at: string; updated_at: string }>();
  }
  if (!member) throw new TeamDirectoryError('Teammate not found. Refresh the directory.', 404);
  if (member.updated_at !== expectedUpdatedAt) throw new TeamDirectoryError('This teammate changed. Refresh before trying again.', 409);
  const now = new Date(Math.max(Date.now(), Date.parse(member.updated_at) + 1 || 0)).toISOString();
  if (action === 'archive' || action === 'delete') await revokeMemberAccess(env, email, now);
  const source = table;
  const gate = "EXISTS (SELECT 1 FROM team_directory_commands WHERE request_id=?)";
  const writes = [env.TG_DATA.prepare(`INSERT INTO team_directory_commands(request_id,email,action,expected_updated_at,actor,created_at)
    SELECT ?,?,?,?,'tyler@trantergrey.com',? FROM ${source} WHERE email=? AND updated_at=?`)
    .bind(requestId,email,action,expectedUpdatedAt,now,email,expectedUpdatedAt)];
  if (action === 'archive' || action === 'restore') {
    const target = action === 'archive' ? 'admin_team_directory_archive' : 'admin_team_directory';
    writes.push(env.TG_DATA.prepare(`INSERT INTO ${target}(email,nickname,created_at,updated_at) SELECT email,nickname,created_at,? FROM ${source} WHERE email=? AND ${gate}`).bind(now,email,requestId));
  }
  if (action !== 'sign-out') writes.push(env.TG_DATA.prepare(`DELETE FROM ${source} WHERE email=? AND ${gate}`).bind(email,requestId));
  else writes.push(env.TG_DATA.prepare(`UPDATE ${source} SET updated_at=? WHERE email=? AND ${gate}`).bind(now,email,requestId));
  // Restoration never silently re-enables login or previously revoked MCP grants.
  if (action !== 'sign-out') writes.push(env.TG_DATA.prepare(`INSERT INTO team_access(email,active,updated_at) SELECT ?,0,? WHERE ${gate} ON CONFLICT(email) DO UPDATE SET active=0,updated_at=excluded.updated_at`).bind(email,now,requestId));
  if (action !== 'restore') writes.push(env.TG_DATA.prepare(`DELETE FROM admin_sessions WHERE lower(user_email)=? AND ${gate}`).bind(email,requestId));
  await env.TG_DATA.batch(writes);
  if (!await env.TG_DATA.prepare('SELECT request_id FROM team_directory_commands WHERE request_id=?').bind(requestId).first()) throw new TeamDirectoryError('This teammate changed. Refresh before trying again.',409);
}
async function revokeMemberAccess(env: AdminEnvironment, email: string, now: string) {
  if (!env.MCP_AUTH) throw new TeamDirectoryError('Connection storage is unavailable. Access was not changed.',503);
  await env.MCP_AUTH.batch([
    env.MCP_AUTH.prepare('UPDATE mcp_invitations SET revoked_at=COALESCE(revoked_at,?) WHERE lower(email)=?').bind(now,email),
    env.MCP_AUTH.prepare("DELETE FROM oauth_records WHERE kind IN ('session','code') AND json_extract(data,'$.invitationId') IN (SELECT id FROM mcp_invitations WHERE lower(email)=?)").bind(email),
  ]);
}
