'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from './AdminTeamDirectory.module.css';

type TeamMember = { active: number; email: string; nickname: string; createdAt: string; updatedAt: string };
type TeamResponse = { members?: TeamMember[]; archivedMembers?: TeamMember[]; nextArchivedOffset?: number | null; member?: TeamMember; error?: string | { message?: string } };

async function readResponse(response: Response): Promise<TeamResponse> {
  const body = await response.json().catch(() => ({})) as TeamResponse;
  if (response.status === 401) {
    window.location.replace('/login?next=/admin/access');
    throw new Error('Sign in to manage team names.');
  }
  if (response.status === 403) {
    window.location.replace('/admin');
    throw new Error('This page is restricted to its owner.');
  }
  if (!response.ok) throw new Error((typeof body.error === 'string' ? body.error : body.error?.message) || 'Unable to save team names.');
  return body;
}

export function AdminTeamDirectory() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [archivedMembers, setArchivedMembers] = useState<TeamMember[]>([]);
  const [menu, setMenu] = useState('');
  const [editing, setEditing] = useState('');
  const [adding, setAdding] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [email, setEmail] = useState('');
  const [nickname, setNickname] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadMembers = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/team-members', { cache: 'no-store' });
      const result = await readResponse(response);
      const archived = [...(result.archivedMembers || [])];
      let next = result.nextArchivedOffset;
      while (next != null) {
        const page = await readResponse(await fetch(`/api/admin/team-members?archivedOffset=${next}`, {cache:'no-store'}));
        archived.push(...(page.archivedMembers || []));
        next = page.nextArchivedOffset;
      }
      setMembers(result.members || []);
      setArchivedMembers(archived);
      setDrafts(Object.fromEntries((result.members || []).map((member) => [member.email, member.nickname])));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load team names.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadMembers(); }, []);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => { if (!(event.target instanceof Element) || !event.target.closest('[data-team-menu]')) setMenu(''); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenu(''); menuTrigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menu]);

  const saveMember = async (event: FormEvent<HTMLFormElement>, memberEmail: string, memberNickname: string) => {
    event.preventDefault();
    setSaving(memberEmail);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/team-members', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: memberEmail, nickname: memberNickname, ...(members.find(member => member.email === memberEmail) ? {expectedUpdatedAt:members.find(member => member.email === memberEmail)!.updatedAt} : {}) }) });
      const result = await readResponse(response);
      if (result.member) {
        setMembers((current) => [...current.filter((item) => item.email !== result.member?.email), result.member as TeamMember].sort((a, b) => a.nickname.localeCompare(b.nickname)));
        setDrafts((current) => ({ ...current, [memberEmail.toLowerCase()]: result.member?.nickname || memberNickname }));
      }
      setNotice('Team directory updated.');
      setEditing(''); setAdding(false);
      setEmail('');
      setNickname('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save nickname.');
    } finally {
      setSaving('');
    }
  };

  const toggleAccess = async (member: TeamMember) => {
    if (member.active && !window.confirm(`Disable access for ${member.nickname}, sign them out, and revoke their MCP invitations?`)) return;
    setSaving(member.email); setError('');
    try {
      await readResponse(await fetch('/api/admin/team-members', {method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({email:member.email,active:!member.active})}));
      await loadMembers();
      setNotice(member.active ? 'Access disabled and existing sessions revoked.' : 'Access enabled. Revoked MCP invitations stay revoked.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to change access.'); }
    finally { setSaving(''); }
  };

  const signEveryoneOut = async () => {
    if (!window.confirm('Sign everyone out of the Deck and admin area? They will need to sign in with Google Workspace again.')) return;
    setSaving('all-sessions');
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/sessions/revoke-all', { method: 'POST' });
      await readResponse(response);
      setNotice('All website sessions have been signed out. Redirecting to sign in…');
      window.setTimeout(() => window.location.replace('/login'), 900);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign out all sessions.');
    } finally {
      setSaving('');
    }
  };

  async function memberAction(member: TeamMember, action: 'archive' | 'restore' | 'delete' | 'sign-out') {
    setMenu('');
    const messages = {
      archive: `Archive ${member.nickname}? This disables website access, signs them out and revokes their MCP connections. Their past work stays intact.`,
      restore: `Restore ${member.nickname} to the directory? Access will stay disabled until you enable it.`,
      delete: `Delete ${member.nickname} from the team directory? This disables access and revokes MCP connections. Past cards, comments and audit history remain. The directory entry cannot be restored after deletion.`,
      'sign-out': `Sign ${member.nickname} out of all website sessions? They can sign in again if access is enabled.`,
    };
    if (!window.confirm(messages[action])) return;
    setSaving(member.email); setError(''); setNotice('');
    try {
      await readResponse(await fetch('/api/admin/team-members', {method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({email:member.email,action,expectedUpdatedAt:member.updatedAt,requestId:crypto.randomUUID()})}));
      await loadMembers();
      setNotice(action === 'restore' ? 'Teammate restored. Access remains disabled.' : action === 'archive' ? 'Teammate archived and access revoked.' : action === 'delete' ? 'Directory entry deleted. Past work is preserved.' : 'Website sessions signed out.');
    } catch(cause) { setError(cause instanceof Error ? cause.message : 'Unable to update teammate.'); }
    finally { setSaving(''); }
  }
  function memberRow(member: TeamMember, archived = false) {
    const owner = member.email === 'tyler@trantergrey.com';
    return <li key={member.email} className={styles.member}>
      <div className={styles.row}>
        <div className={styles.identity}><strong>{member.nickname}</strong><span>{member.email}</span></div>
        <span className={`${styles.badge} ${member.active ? styles.enabled : ''}`}>{owner ? 'Owner' : archived ? 'Archived' : member.active ? 'Enabled' : 'Disabled'}</span>
        <div className={styles.menuAnchor} data-team-menu onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMenu(''); }}>
          <button className={styles.menuTrigger} type="button" disabled={Boolean(saving)} aria-label={`Manage ${member.nickname}`} aria-haspopup="menu" aria-expanded={menu === member.email} onKeyDown={event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); const trigger = event.currentTarget; menuTrigger.current = trigger; setMenu(member.email); window.requestAnimationFrame(() => trigger.parentElement?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()); }
          }} onClick={event => { menuTrigger.current = event.currentTarget; setMenu(menu === member.email ? '' : member.email); }}>•••</button>
          {menu === member.email && <div className={styles.menu} role="menu" aria-label={`Actions for ${member.nickname}`} onKeyDown={event => {
            if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
            event.preventDefault();
            const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
          }}>
            {!archived && <button type="button" role="menuitem" onClick={() => { setMenu(''); setEditing(member.email); }}>Edit nickname</button>}
            <button type="button" role="menuitem" onClick={() => { setMenu(''); void navigator.clipboard.writeText(member.email).then(() => setNotice('Email copied.'), () => setError('Unable to copy email.')); }}>Copy email</button>
            {!archived && <button type="button" role="menuitem" disabled={owner} onClick={() => { setMenu(''); void toggleAccess(member); }}>{member.active ? 'Disable access' : 'Enable access'}</button>}
            {!archived && <button type="button" role="menuitem" disabled={owner} onClick={() => void memberAction(member,'sign-out')}>Sign out website sessions</button>}
            <button type="button" role="menuitem" disabled={owner} onClick={() => void memberAction(member, archived ? 'restore' : 'archive')}>{archived ? 'Restore to directory' : 'Archive member'}</button>
            <button type="button" role="menuitem" disabled={owner} className={styles.danger} onClick={() => void memberAction(member,'delete')}>Delete from directory</button>
          </div>}
        </div>
      </div>
      {editing === member.email && !archived && <form className={styles.edit} onSubmit={event => void saveMember(event, member.email, drafts[member.email] ?? member.nickname)}>
        <label><span>Nickname for {member.email}</span><input autoFocus value={drafts[member.email] ?? member.nickname} onChange={event => setDrafts(current => ({...current,[member.email]:event.target.value}))} maxLength={80} required /></label>
        <button type="submit" disabled={Boolean(saving) || (drafts[member.email] ?? member.nickname) === member.nickname}>Save</button>
        <button type="button" disabled={Boolean(saving)} onClick={() => { setEditing(''); setDrafts(current => ({...current,[member.email]:member.nickname})); }}>Cancel</button>
      </form>}
    </li>;
  }
  return <div className={`admin-team-directory ${styles.directory}`}>
    <section className="admin-team-directory-panel">
      <header><div><p className="eyebrow">Deck assignments</p><h2>Team members <span className={styles.count}>{members.length}</span></h2></div><button type="button" disabled={Boolean(saving)} aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : 'Add person'}</button></header>
      <p className="admin-team-directory-intro">Manage names and access for your team. Use each person’s menu for account actions. Archiving disables access and keeps their past work intact.</p>
      {adding && <form className="admin-team-directory-add" onSubmit={event => void saveMember(event, email, nickname)}>
        <label><span>Workspace email</span><input type="email" autoComplete="off" placeholder="name@trantergrey.com" value={email} onChange={event => setEmail(event.target.value)} required /></label>
        <label><span>Nickname</span><input autoComplete="off" placeholder="Name shown in the Deck" value={nickname} onChange={event => setNickname(event.target.value)} maxLength={80} required /></label>
        <button type="submit" disabled={Boolean(saving)}>Add person</button>
      </form>}
      {error && <p className="admin-team-directory-error" role="alert">{error}</p>}
      {notice && <p className="admin-team-directory-notice" role="status">{notice}</p>}
      {loading ? <p className="admin-team-directory-empty">Loading team members…</p> : <>
        {members.length ? <ul className={styles.list}>{members.map(member => memberRow(member))}</ul> : <p className="admin-team-directory-empty">No teammates yet.</p>}
        {archivedMembers.length > 0 && <details className={styles.archived}><summary>Archived members ({archivedMembers.length})</summary><ul className={styles.list}>{archivedMembers.map(member => memberRow(member,true))}</ul></details>}
      </>}
    </section>
    <section className="admin-team-signout-panel"><div><h2>Website sessions</h2><p>Sign out every active session on this site. This does not sign anyone out of Google Workspace.</p></div><button type="button" onClick={() => void signEveryoneOut()} disabled={Boolean(saving)}>{saving === 'all-sessions' ? 'Signing everyone out…' : 'Sign everyone out'}</button></section>
  </div>;
}
