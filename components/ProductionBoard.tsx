'use client';
import { createDeckBoardReader } from '@/lib/deck-board-reader';
import { deckCollision, deckDropPlacement } from '@/lib/deck-drag';
import { filmingDates } from '@/lib/filming-dates';
import { cardSignal, type CardSignalFields } from '@/lib/card-signal';

import { ColumnColorDialog } from './ColumnColorDialog';
import { DeckActivity } from './DeckActivity';
import activityStyles from './DeckActivityPreview.module.css';
import { useDeckReturnAnimation } from './useDeckReturnAnimation';
import mobileDragStyles from './ProductionBoardMobileDrag.module.css';
import { columnColorStyle } from '@/lib/deck-colors';
import type { CSSProperties } from 'react';
import { UiIcon } from '@/components/UiIcon';

import { DndContext, DragEndEvent, DragOverlay, DragOverEvent, DragStartEvent, KeyboardSensor, PointerSensor, TouchSensor, MouseSensor, MeasuringStrategy, useDroppable, useDndContext, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRetryId } from './useRetryId';
import { useLiveRefresh } from './useLiveRefresh';
import { DeckCardMeta } from './DeckCardMeta';
import { ProductionCard } from './ProductionCard';
import { ClientPicker } from './ClientPicker';
import { TeamMemberPicker } from './TeamMemberPicker';

type Card = CardSignalFields & { byline?: { author: string | null; kind: 'created' | 'content' } | null; id: string; title: string; client?: string; columnSourceId: string; position: number | null; archived: number; createdAt?: string; updatedAt?: string; dueOn?: string; completedAt?: string; commentsCount?: number };
type Column = { sourceId: string; name: string; cardsCount: number; color?: string | null };
type BoardData = { columns: Column[]; cards: Card[]; clients: string[]; assignees: string[] };
type NewCardDraft = { expectedUpdatedAt?: string; id: string; title: string; notes: string; client: string; assignedTo: string; dueOn: string; columnSourceId: string; archived: boolean };
type DropTargetData = { type?: string; columnSourceId?: string };

const cardFromLocation = () => new URLSearchParams(window.location.search).get('card') || '';
const newCardColumnFromLocation = () => new URLSearchParams(window.location.search).get('newCard') || '';
const byPosition = (first: Card, second: Card) => (first.position ?? Number.MAX_SAFE_INTEGER) - (second.position ?? Number.MAX_SAFE_INTEGER);
const completionMonth = (card: Card) => {
  const date = card.completedAt || card.updatedAt || card.createdAt;
  if (!date || Number.isNaN(Date.parse(date))) return '';
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date));
};
const updatedDateTone = (card: Card) => {
  const updated = card.updatedAt ? new Date(card.updatedAt).getTime() : NaN;
  const ageInDays = Number.isNaN(updated) ? 0 : (Date.now() - updated) / 86_400_000;
  if (card.dueOn) {
    const due = Date.parse(`${card.dueOn.slice(0, 10)}T00:00:00Z`);
    const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const daysUntilDue = (due - today) / 86_400_000;
    if (!Number.isNaN(due) && daysUntilDue < 0) return ' is-overdue';
    if (!Number.isNaN(due) && daysUntilDue <= 14) return ' is-due-soon';
  }
  if (ageInDays > 42) return ' is-overdue';
  if (ageInDays >= 28) return ' is-due-soon';
  return ' is-recent';
};
function SortableProductionCard({ card, onOpen, isOpen }: { card: Card; onOpen: (id: string, target?: string) => void; isOpen: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id, data: { type: 'card', columnSourceId: card.columnSourceId } });
  const signal = cardSignal(card);
  return <a
    ref={setNodeRef}
    {...attributes}
    {...listeners}
    aria-grabbed={isDragging}
    className={`${isDragging ? 'is-dragging' : ''}${isOpen ? ' is-open-card' : ''}`}
    aria-current={isOpen ? 'true' : undefined}
    style={{ transform: CSS.Transform.toString(transform), transition }}
    href={`/admin/production?card=${encodeURIComponent(card.id)}`}
    onClick={(event) => { event.preventDefault(); if (!isDragging) onOpen(card.id, signal?.target); }}
  >
    {card.client && <small className="production-card-client">{card.client}</small>}
    <b>{card.title}</b>
    {signal && signal.kind !== 'addition' && <span className={`production-card-signal is-${signal.kind}`} title={signal.kind === 'date' ? `Filming dates: ${filmingDates(card.filmingOn).join(', ')}` : signal.label}>{signal.label}</span>}
    {card.archived === 1 && <small>Archived</small>}
    {card.dueOn && <small>Due {card.dueOn}</small>}
    <small className="production-card-byline">{card.byline?.author ? `${card.byline.kind === 'created' ? 'Created by' : 'Latest content by'} ${card.byline.author}` : card.byline?.kind === 'content' ? 'Latest content author not recorded' : 'Creator not recorded'}</small>
    <DeckCardMeta
      createdAt={card.createdAt}
      updatedAt={card.updatedAt}
      commentsCount={card.commentsCount}
      muxAddedAt={card.muxAddedAt}
      galleryAddedAt={card.galleryAddedAt}
      dateTone={updatedDateTone(card)}
    />
  </a>;
}

function ProductionColumn({ column, cards, selectedCardId, collapsedForDrawer, collapsedForCompact, expanded, isCollapsible, isDropTarget, menuOpen, onSelect, onOpenCard, onMenu, onAction }: { column: Column; cards: Card[]; selectedCardId: string; collapsedForDrawer: boolean; collapsedForCompact: boolean; expanded: boolean; isCollapsible: boolean; isDropTarget: boolean; menuOpen: boolean; onSelect: () => void; onOpenCard: (id: string, target?: string) => void; onMenu: () => void; onAction: (action: 'oldest' | 'newest' | 'add' | 'rename' | 'archive' | 'color') => void }) {
  const { measureDroppableContainers } = useDndContext();
  const collapsed = collapsedForDrawer || collapsedForCompact || (isCollapsible && !expanded);
  const { setNodeRef } = useDroppable({ id: column.sourceId, data: { type: 'column', columnSourceId: column.sourceId, collapsed } });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setScrollEdges({ top: element.scrollTop > 1, bottom: element.scrollTop + element.clientHeight < element.scrollHeight - 1 });
    update();
    element.addEventListener('scroll', update, { passive: true });
    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(element);
    if (element.firstElementChild) resizeObserver.observe(element.firstElementChild);
    const mutationObserver = new MutationObserver(update);
    mutationObserver.observe(element, { childList: true, subtree: true });
    return () => { element.removeEventListener('scroll', update); resizeObserver.disconnect(); mutationObserver.disconnect(); };
  }, [cards.length, collapsed]);
  return <section ref={setNodeRef} onAnimationEnd={() => measureDroppableContainers([])} data-column-color={column.color || undefined} style={columnColorStyle(column.color) as CSSProperties} className={`production-column${isCollapsible ? ' is-collapsible' : ''}${expanded ? ' is-expanded' : ''}${collapsedForDrawer ? ' is-drawer-collapsed' : ''}${collapsedForCompact ? ' is-compact-collapsed' : ''}${isDropTarget ? ' is-drop-target' : ''}`}>
    <header><button type="button" aria-expanded={!collapsedForDrawer && !collapsedForCompact && (!isCollapsible || expanded)} onClick={onSelect}><h2>{column.name}</h2></button><div className="production-column-menu"><button type="button" className="production-column-add-card" aria-label={`Add card to ${column.name}`} onClick={(event) => { event.stopPropagation(); onAction('add'); }}><UiIcon name="plus" /></button><span>{column.cardsCount}</span><button type="button" className="production-column-menu-trigger" aria-label={`Column options for ${column.name}`} aria-expanded={menuOpen} onClick={(event) => { event.stopPropagation(); onMenu(); }}><UiIcon name="more" /></button>{menuOpen && <div className="production-column-menu-popover" role="menu"><button type="button" role="menuitem" onClick={() => onAction('oldest')}>Sort by oldest first</button><button type="button" role="menuitem" onClick={() => onAction('newest')}>Sort by newest first</button><button type="button" role="menuitem" onClick={() => onAction('add')}>Add card</button><button type="button" role="menuitem" onClick={() => onAction('rename')}>Rename column</button><button type="button" role="menuitem" onClick={() => onAction('color')}>Change color</button><button type="button" role="menuitem" onClick={() => onAction('archive')}>Archive column</button></div>}</div></header>
    {collapsed && <span className="production-collapsed-count">{column.cardsCount}</span>}
    <div className={`production-column-content${scrollEdges.top ? ' has-scroll-above' : ''}${scrollEdges.bottom ? ' has-scroll-below' : ''}`}><div ref={scrollRef} className="production-column-scroll"><SortableContext items={cards.map((card) => card.id)} strategy={verticalListSortingStrategy}><div>{(() => { let previousMonth = ''; const showMonthDividers = column.name.toLowerCase() === 'done'; return cards.map((card) => { const month = showMonthDividers ? completionMonth(card) : ''; const showDivider = Boolean(month && month !== previousMonth); if (month) previousMonth = month; return <Fragment key={card.id}>{showDivider && <div className="production-month-divider"><span>{month}</span></div>}<SortableProductionCard card={column.name.toLowerCase() === 'done' ? { ...card, completedAt: card.completedAt || 'done' } : card} onOpen={onOpenCard} isOpen={card.id === selectedCardId} /></Fragment>; }); })()}</div></SortableContext></div><div className="production-column-scroll-shadow production-column-scroll-shadow-top" aria-hidden="true" /><div className="production-column-scroll-shadow production-column-scroll-shadow-bottom" aria-hidden="true" /></div>
  </section>;
}

function ProductionNewCard({ column, columns, clients, assignees, initialClient = '', onCreated }: { initialClient?: string; column: Column; columns: Column[]; clients: string[]; assignees: string[]; onCreated: (draft: NewCardDraft) => void }) {
  const [title, setTitle] = useState('');
  const [client, setClient] = useState(initialClient);
  const [assignedTo, setAssignedTo] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [notes, setNotes] = useState('');
  const [columnSourceId, setColumnSourceId] = useState(column.sourceId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const retryId = useRetryId();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) { setError('Add a title to create this card.'); return; }
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/admin/production-board/cards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ columnSourceId, title, client, assignedTo, dueOn, notes, requestId: retryId({ columnSourceId, title, client, assignedTo, dueOn, notes }) }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to create this card.');
      onCreated({ expectedUpdatedAt: payload.expectedUpdatedAt, id: payload.id, title, notes, client, assignedTo, dueOn, columnSourceId, archived: false });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create this card.'); }
    finally { setSaving(false); }
  };
  return <form className="production-card is-drawer-card production-new-card" onSubmit={submit}>
    <div className="production-card-heading"><div><p className="eyebrow">New production card</p><input className="production-inline-title" aria-label="Card title" value={title} maxLength={240} placeholder="Untitled card" onChange={(event) => setTitle(event.target.value)} autoFocus disabled={saving} /></div></div>
    {error && <p className="production-save-error">{error}</p>}
    <dl className="production-properties production-inline-properties"><div><dt>Client</dt><dd><ClientPicker value={client} clients={clients} onChange={setClient} disabled={saving} placeholder="Search or add a client" /></dd></div><div><dt>Assigned to</dt><dd><TeamMemberPicker value={assignedTo} members={assignees} onChange={setAssignedTo} disabled={saving} /></dd></div><div><dt>Due on</dt><dd><input type="date" className={dueOn ? undefined : "is-empty"} value={dueOn} onChange={(event) => setDueOn(event.target.value)} disabled={saving} /></dd></div><div><dt>Status</dt><dd><select value={columnSourceId} onChange={(event) => setColumnSourceId(event.target.value)} disabled={saving}>{columns.map((item) => <option key={item.sourceId} value={item.sourceId}>{item.name}</option>)}</select></dd></div></dl>
    <section className="production-card-notes production-inline-notes"><div className="production-inline-notes-heading"><h2>Notes</h2></div><textarea value={notes} rows={6} placeholder="Add notes…" onChange={(event) => setNotes(event.target.value)} disabled={saving} /></section>
    <div className="production-new-card-actions"><button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create card'}</button></div>
  </form>;
}

export function ProductionBoard() {
  const { boardRef, prepareReturn } = useDeckReturnAnimation();
  const [data, setData] = useState<BoardData | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  const [cardId, setCardId] = useState('');
  const [signalTarget, setSignalTarget] = useState('');
  const [newCardColumnId, setNewCardColumnId] = useState('');
  const [newCardClient, setNewCardClient] = useState('');
  const [expandedColumnId, setExpandedColumnId] = useState('');
  const [compactBoard, setCompactBoard] = useState(false);
  const [phoneBoard, setPhoneBoard] = useState(false);
  const [mobileTouchBoard, setMobileTouchBoard] = useState(false);
  const [activeDragCardId, setActiveDragCardId] = useState('');
  const [dropColumnId, setDropColumnId] = useState('');
  const [menuColumnId, setMenuColumnId] = useState('');
  const [colorColumn, setColorColumn] = useState<Column | null>(null);
  const [movingCardId, setMovingCardId] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  const [returnToActivity, setReturnToActivity] = useState(false);
  const [newlyCreatedCard, setNewlyCreatedCard] = useState<NewCardDraft | null>(null);
  const [clientReminderOpen, setClientReminderOpen] = useState(false);
  const [reminderClient, setReminderClient] = useState('');
  const [savingReminderClient, setSavingReminderClient] = useState(false);
  const dragOpenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const mobileSensors = useSensors(useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }), useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const [loadBoard] = useState(() => createDeckBoardReader<BoardData>());

  useEffect(() => {
    setCardId(cardFromLocation());
    setNewCardColumnId(newCardColumnFromLocation()); setNewCardClient(new URLSearchParams(window.location.search).get('client') || '');
    const onPopState = () => { setCardId(cardFromLocation()); setNewCardColumnId(newCardColumnFromLocation()); setNewCardClient(new URLSearchParams(window.location.search).get('client') || ''); };
    addEventListener('popstate', onPopState);
    return () => removeEventListener('popstate', onPopState);
  }, []);
  useEffect(() => {
    const query = matchMedia('(max-width: 980px)'); const phoneQuery = matchMedia('(max-width: 620px)'); const touchQuery = matchMedia('(max-width: 980px) and (pointer: coarse)');
    const update = () => { setCompactBoard(query.matches); setPhoneBoard(phoneQuery.matches); setMobileTouchBoard(touchQuery.matches); };
    update(); query.addEventListener('change', update); phoneQuery.addEventListener('change', update); touchQuery.addEventListener('change', update);
    return () => { query.removeEventListener('change', update); phoneQuery.removeEventListener('change', update); touchQuery.removeEventListener('change', update); };
  }, []);
  useEffect(() => { loadBoard().then((payload) => payload && setData(payload)).catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to open the production board.')); }, [loadBoard]);
  useEffect(() => () => { if (dragOpenTimer.current) clearTimeout(dragOpenTimer.current); }, []);

  useLiveRefresh(async signal => { const payload = await loadBoard(signal); if (payload && !signal.aborted) setData(payload); }, Boolean(data) && !activeDragCardId && !movingCardId && !menuColumnId && !colorColumn && !savingReminderClient && !cardId && !newCardColumnId);
  const clientOptions = useMemo(() => [...new Set(data?.cards.map(card => card.client?.trim()).filter((client): client is string => Boolean(client)) || [])].sort((a, b) => a.localeCompare(b)), [data]);
  const filteredCards = useMemo(() => {
    const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return data?.cards.filter(card => {
      const client = card.client?.trim() || '';
      if (clientFilter && (clientFilter === '__no_client__' ? Boolean(client) : client !== clientFilter)) return false;
      const text = `${card.title} ${client}`.toLocaleLowerCase();
      return words.every(word => text.includes(word));
    }) || [];
  }, [data, search, clientFilter]);
  const filtering = Boolean(search.trim() || clientFilter);
  const selectedCard = useMemo(() => data?.cards.find((card) => card.id === cardId) || null, [cardId, data]);
  const activeDragCard = useMemo(() => data?.cards.find((card) => card.id === activeDragCardId) || null, [activeDragCardId, data]);
  const mobileDrag = mobileTouchBoard && Boolean(activeDragCard);
  const resolvedNewColumnId = newCardColumnId === '1' ? (data?.columns.find(column => column.name.toLowerCase() === 'triage') || data?.columns[0])?.sourceId || '' : newCardColumnId;
  const drawerColumnId = selectedCard?.columnSourceId || resolvedNewColumnId;
  useEffect(() => { if (drawerColumnId) setExpandedColumnId(drawerColumnId); }, [cardId, newCardColumnId, drawerColumnId]);
  const clearDragOpenTimer = () => { if (dragOpenTimer.current) clearTimeout(dragOpenTimer.current); dragOpenTimer.current = null; };
  const setCardInUrl = (id = '', target = '') => {
    setSignalTarget(target);
    if (id) setActivityOpen(false);
    const url = new URL(location.href); if (id) url.searchParams.set('card', id); else url.searchParams.delete('card'); url.searchParams.delete('newCard'); url.searchParams.delete('client'); setNewCardClient('');
    history.pushState({}, '', url);
    const nextCard = data?.cards.find((card) => card.id === id); if (nextCard) setExpandedColumnId(nextCard.columnSourceId);
    setCardId(id);
    setNewCardColumnId('');
  };
  const setNewCardInUrl = (columnSourceId = '') => {
    const url = new URL(location.href); url.searchParams.delete('card'); url.searchParams.delete('client'); setNewCardClient('');
    if (columnSourceId) url.searchParams.set('newCard', columnSourceId); else url.searchParams.delete('newCard');
    history.pushState({}, '', url);
    if (columnSourceId) setExpandedColumnId(columnSourceId);
    setCardId(''); setNewCardColumnId(columnSourceId);
  };
  const closeCardDrawer = () => {
    if (newlyCreatedCard && newlyCreatedCard.id === cardId && !newlyCreatedCard.client.trim()) { setReminderClient(''); setClientReminderOpen(true); return; }
    setCardInUrl();
  };
  const saveReminderClient = async () => {
    if (!newlyCreatedCard || !reminderClient.trim()) return;
    setSavingReminderClient(true);
    try {
      const latestResponse = await fetch(`/api/admin/production-board/${encodeURIComponent(newlyCreatedCard.id)}`, { cache: 'no-store' });
      const latest = await latestResponse.json();
      if (!latestResponse.ok) throw new Error(latest.error || 'Unable to read the latest card.');
      const current = latest.card;
      const assigned = JSON.parse(current.assignees_json || '[]') as Array<string | {name?: string}>;
      const update = { title: current.title, notes: '', notesHtml: current.notes_html || '', assignedTo: assigned.map(person => typeof person === 'string' ? person : person.name || '').filter(Boolean).join(', '), dueOn: current.due_on || '', columnSourceId: current.column_source_id, archived: current.archived === 1, expectedUpdatedAt: current.updatedAt, client: reminderClient };
      const response = await fetch(`/api/admin/production-board/${encodeURIComponent(newlyCreatedCard.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(update) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to save this client.');
      setClientReminderOpen(false); setNewlyCreatedCard(null); setCardInUrl();
      const refreshed = await loadBoard(); if (refreshed) setData(refreshed);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save this client.'); }
    finally { setSavingReminderClient(false); }
  };
  const selectColumn = (column: Column) => {
    if (cardId || compactBoard) { setExpandedColumnId(column.sourceId); return; }
    if (['triage', 'not now', 'done'].includes(column.name.toLowerCase())) setExpandedColumnId((current) => current === column.sourceId ? '' : column.sourceId);
  };
  const runColumnAction = async (column: Column, action: 'oldest' | 'newest' | 'add' | 'rename' | 'archive' | 'color') => {
    setMenuColumnId(''); setError('');
    if (action === 'color') { setColorColumn(column); return; }
    try {
      if (action === 'add') {
        setNewCardInUrl(column.sourceId); return;
      }
      if (action === 'rename') {
        const name = prompt('Column name', column.name); if (!name?.trim()) return;
        const response = await fetch(`/api/admin/production-board/columns/${encodeURIComponent(column.sourceId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'rename', name }) });
        const payload = await response.json(); if (!response.ok) throw new Error(payload.error || 'Unable to rename column.');
      } else if (action === 'archive') {
        if (!confirm(`Archive “${column.name}”? Its cards will be preserved locally but hidden from the active board.`)) return;
        const response = await fetch(`/api/admin/production-board/columns/${encodeURIComponent(column.sourceId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'archive' }) });
        const payload = await response.json(); if (!response.ok) throw new Error(payload.error || 'Unable to archive column.');
      } else {
        const response = await fetch(`/api/admin/production-board/columns/${encodeURIComponent(column.sourceId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sort', direction: action }) });
        const payload = await response.json(); if (!response.ok) throw new Error(payload.error || 'Unable to sort column.');
      }
      const refreshed = await loadBoard(); if (refreshed) setData(refreshed);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to update column.'); }
  };
  const moveCard = async (card: Card, columnSourceId: string, beforeCardId = '') => {
    if (!data) return;
    const previous = data;
    const targetCards = data.cards.filter((item) => item.columnSourceId === columnSourceId && item.id !== card.id).sort(byPosition);
    const targetIndex = beforeCardId ? targetCards.findIndex((item) => item.id === beforeCardId) : -1;
    const placementIndex = targetIndex < 0 ? targetCards.length : targetIndex;
    const orderedCards = [...targetCards]; orderedCards.splice(placementIndex, 0, card);
    const positions = new Map(orderedCards.map((item, index) => [item.id, (index + 1) * 1000]));
    const position = positions.get(card.id) || 0;
    setMovingCardId(card.id); setError(''); setDropColumnId('');
    setData({
      clients: data.clients,
      assignees: data.assignees,
      cards: data.cards.map((item) => item.id === card.id ? { ...item, columnSourceId, position } : item.columnSourceId === columnSourceId && positions.has(item.id) ? { ...item, position: positions.get(item.id) ?? item.position } : item),
      columns: data.columns.map((column) => card.columnSourceId !== columnSourceId && column.sourceId === card.columnSourceId ? { ...column, cardsCount: column.cardsCount - 1 } : card.columnSourceId !== columnSourceId && column.sourceId === columnSourceId ? { ...column, cardsCount: column.cardsCount + 1 } : column),
    });
    try {
      const response = await fetch(`/api/admin/production-board/${encodeURIComponent(card.id)}/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedUpdatedAt: card.updatedAt, columnSourceId, beforeCardId: beforeCardId || undefined }) });
      const payload = await response.json(); if (!response.ok) throw new Error(payload.error || 'Unable to move this card.');
      const refreshed = await loadBoard(); if (refreshed) setData(refreshed);
    } catch (cause) { setData(previous); setError(cause instanceof Error ? cause.message : 'Unable to move this card.'); }
    finally { setMovingCardId(''); }
  };
  const columnForDropTarget = (event: DragOverEvent | DragEndEvent) => (event.over?.data.current as DropTargetData | undefined)?.columnSourceId || '';
  const onDragStart = (event: DragStartEvent) => { setActiveDragCardId(String(event.active.id)); if (mobileTouchBoard) { clearDragOpenTimer(); setMenuColumnId(''); } };
  const onDragOver = (event: DragOverEvent) => {
    const columnSourceId = columnForDropTarget(event); setDropColumnId(columnSourceId);
    clearDragOpenTimer();
    if (mobileDrag) return;
    const column = data?.columns.find((item) => item.sourceId === columnSourceId);
    if (!column || !activeDragCardId) return;
    const drawerOpen = Boolean(selectedCard || newCardColumnId);
    const collapsed = drawerOpen ? column.sourceId !== (expandedColumnId || drawerColumnId) : compactBoard ? column.sourceId !== (expandedColumnId || data?.columns[0]?.sourceId) : ['triage', 'not now', 'done'].includes(column.name.toLowerCase()) && column.sourceId !== expandedColumnId;
    if (!collapsed || dragOpenTimer.current) return;
    dragOpenTimer.current = setTimeout(() => { setExpandedColumnId(column.sourceId); dragOpenTimer.current = null; }, 550);
  };
  const onDragEnd = (event: DragEndEvent) => {
    prepareReturn(mobileDrag);
    clearDragOpenTimer(); setDropColumnId(''); setActiveDragCardId('');
    if (!data || !event.over || event.over.id === event.active.id || movingCardId) return;
    const card = data.cards.find((item) => item.id === String(event.active.id));
    const columnSourceId = columnForDropTarget(event); if (!card || !columnSourceId) return;
    const destinationCards = data.cards.filter(item => item.columnSourceId === columnSourceId).sort(byPosition);
    const rect = event.active.rect.current.translated || event.active.rect.current.initial;
    const after = Boolean(rect && rect.top + rect.height / 2 > event.over.rect.top + event.over.rect.height / 2);
    const beforeCardId = deckDropPlacement(destinationCards.map(item => item.id), card.id, String(event.over.id), card.columnSourceId === columnSourceId, after);
    if (beforeCardId === null) return;
    void moveCard(card, columnSourceId, beforeCardId);
  };

  if (error) return <p className="admin-empty">{error}</p>;
  if (!data) return <p className="admin-empty">Opening the Basecamp archive…</p>;
  if (!data.columns.length) return <p className="admin-empty">The archive has not been imported yet. Run the read-only Basecamp importer after configuring its credentials and private attachment bucket.</p>;

  const isCollapsible = (column: Column) => ['triage', 'not now', 'done'].includes(column.name.toLowerCase());
  const drawerOpen = Boolean(selectedCard || newCardColumnId); const activeDrawerColumnId = expandedColumnId || drawerColumnId; const activeCompactColumnId = expandedColumnId || data.columns[0]?.sourceId || '';
  const compactRailWidth = phoneBoard ? '32px' : '52px'; const compactLaneWidth = phoneBoard ? 'minmax(160px, 1fr)' : 'minmax(240px, 1fr)';
  const gridTemplateColumns = data.columns.map((column) => drawerOpen ? column.sourceId === activeDrawerColumnId ? compactLaneWidth : compactRailWidth : compactBoard ? column.sourceId === activeCompactColumnId ? compactLaneWidth : compactRailWidth : isCollapsible(column) && column.sourceId !== expandedColumnId ? '58px' : 'minmax(0, 1fr)').join(' ');

  return <div className={`production-board-layout${drawerOpen ? ' is-drawer-open' : ''}${!drawerOpen ? ` ${activityStyles.layout}` : ''}`}>
    <form className="production-board-filters" role="search" aria-label="Search the Deck" onSubmit={event => event.preventDefault()}>
      <label className="production-board-search"><span>search</span><input type="search" value={search} placeholder="Search cards…" onChange={event => setSearch(event.target.value)} disabled={Boolean(activeDragCardId)} /></label>
      <label className="production-board-client-filter"><span>client</span><select value={clientFilter} onChange={event => setClientFilter(event.target.value)} disabled={Boolean(activeDragCardId)}><option value="">All clients</option><option value="__no_client__">No client</option>{clientOptions.map(client => <option key={client} value={client}>{client}</option>)}</select></label>
      <span className="production-board-filter-count" role="status">{filtering ? `${filteredCards.length} of ${data.cards.length} cards` : `${data.cards.length} cards`}</span>
      {filtering && <button type="button" className="production-board-clear-filters" onClick={() => { setSearch(''); setClientFilter(''); }}>Clear filters</button>}
      <span className="production-board-eyebrow">the deck</span>
    </form>
    {filtering && !filteredCards.length && <p className="production-board-no-results">No cards match your search and client filter.</p>}
    <DndContext sensors={mobileTouchBoard ? mobileSensors : sensors} collisionDetection={deckCollision} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }} autoScroll={mobileDrag ? { canScroll: element => element.classList.contains('production-column-scroll'), threshold: { x: 0, y: 0.2 } } : undefined} onDragStart={onDragStart} onDragOver={onDragOver} onDragCancel={() => { prepareReturn(mobileDrag); clearDragOpenTimer(); setDropColumnId(''); setActiveDragCardId(''); }} onDragEnd={onDragEnd}>
      <div ref={boardRef} className={`production-board${mobileTouchBoard ? ` ${mobileDragStyles.touchBoard}` : ''}${mobileDrag ? ` ${mobileDragStyles.dragBoard}` : ''}`} style={{ gridTemplateColumns: mobileDrag ? 'calc(100vw / 3 - 16px) calc(100vw - 32px)' : gridTemplateColumns, ...(mobileDrag ? { gridTemplateRows: `repeat(${Math.max(1, data.columns.length - 1)}, minmax(0, 1fr))` } : {}) }} aria-label="The Deck">{data.columns.map((column) => {
        const collapsedForDrawer = drawerOpen && column.sourceId !== activeDrawerColumnId;
        const collapsedForCompact = mobileDrag ? column.sourceId !== activeDragCard?.columnSourceId : !drawerOpen && compactBoard && column.sourceId !== activeCompactColumnId;
        const expanded = mobileDrag ? column.sourceId === activeDragCard?.columnSourceId : drawerOpen ? column.sourceId === activeDrawerColumnId : compactBoard ? column.sourceId === activeCompactColumnId : column.sourceId === expandedColumnId;
        const cards = filteredCards.filter((card) => card.columnSourceId === column.sourceId).sort(byPosition);
        return <ProductionColumn column={filtering ? { ...column, cardsCount: cards.length } : column} cards={cards} selectedCardId={cardId} collapsedForDrawer={collapsedForDrawer} collapsedForCompact={collapsedForCompact} expanded={expanded} isCollapsible={isCollapsible(column)} isDropTarget={dropColumnId === column.sourceId} menuOpen={menuColumnId === column.sourceId} onSelect={() => selectColumn(column)} onOpenCard={setCardInUrl} onMenu={() => setMenuColumnId((current) => current === column.sourceId ? '' : column.sourceId)} onAction={(action) => { void runColumnAction(column, action); }} key={column.sourceId} />;
      })}</div>
      <DragOverlay dropAnimation={null} zIndex={mobileDrag ? 1200 : 999}>{activeDragCard && <div className="production-card-drag-overlay"><b>{activeDragCard.title}</b></div>}</DragOverlay>
    </DndContext>
    <DeckActivity open={activityOpen} hidden={drawerOpen || mobileDrag} onOpen={() => { setCardInUrl(); setActivityOpen(true); }} onClose={() => setActivityOpen(false)} onCard={(id) => { setActivityOpen(false); setReturnToActivity(true); setCardInUrl(id); }} />
    {colorColumn && <ColumnColorDialog columnId={colorColumn.sourceId} name={colorColumn.name} color={colorColumn.color} onClose={() => setColorColumn(null)} onSaved={(color) => setData((current) => current && ({ ...current, columns: current.columns.map((column) => column.sourceId === colorColumn.sourceId ? { ...column, color } : column) }))} />}
    {(selectedCard || newCardColumnId) && <aside className="production-card-drawer" style={columnColorStyle(data.columns.find(column => column.sourceId === drawerColumnId)?.color) as CSSProperties} aria-label={selectedCard ? `${selectedCard.title} details` : 'New card'}><div className="production-drawer-topbar">{returnToActivity ? <button type="button" onClick={() => { setCardInUrl(); setReturnToActivity(false); setActivityOpen(true); }}><UiIcon name="back" /> Back to activity</button> : <span>{selectedCard ? 'Production record' : 'New production card'}</span>}<button type="button" onClick={closeCardDrawer} aria-label="Close card details">Close <UiIcon name="close" /></button></div>{selectedCard ? <ProductionCard key={selectedCard.id} id={selectedCard.id} focusTarget={signalTarget} drawer onUpdated={() => loadBoard().then((payload) => payload && setData(payload))} onDeleted={() => { setNewlyCreatedCard(null); setCardInUrl(); void loadBoard().then((payload) => payload && setData(payload)); }} /> : (() => { const column = data.columns.find((item) => item.sourceId === resolvedNewColumnId); return column ? <ProductionNewCard key={column.sourceId + newCardClient} initialClient={(data.clients || []).find(name => name === newCardClient) || ''} column={column} columns={data.columns} clients={data.clients || []} assignees={data.assignees || []} onCreated={(draft) => { setNewlyCreatedCard(draft); void loadBoard().then((payload) => { if (payload) setData(payload); setCardInUrl(draft.id); }); }} /> : null; })()}</aside>}
    {clientReminderOpen && <div className="client-reminder-modal" role="dialog" aria-modal="true" aria-labelledby="card-client-reminder-title"><div className="client-reminder-panel"><p>One last detail</p><h2 id="card-client-reminder-title">Leave this new card without a client?</h2><span>Adding a client now keeps this card connected to the right work. You can still close it without one.</span><div className="client-reminder-picker"><ClientPicker value={reminderClient} clients={data.clients || []} onChange={setReminderClient} onClientsChanged={(clients) => setData((current) => current ? { ...current, clients } : current)} placeholder="Search or add a client" disabled={savingReminderClient} /></div><div className="client-reminder-actions"><button type="button" disabled={savingReminderClient} onClick={() => { setClientReminderOpen(false); setNewlyCreatedCard(null); setCardInUrl(); }}>Save without client</button><button className="primary" type="button" disabled={savingReminderClient || !reminderClient.trim()} onClick={() => void saveReminderClient()}>{savingReminderClient ? 'Saving…' : 'Save client'}</button></div></div></div>}
  </div>;
}
