'use client';

import { DndContext, DragOverlay, PointerSensor, TouchSensor, MouseSensor, MeasuringStrategy, pointerWithin, useDroppable, useDndContext, useSensor, useSensors, type DragEndEvent, type DragOverEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from '@/app/app/team-app.module.css';
import mobile from '@/app/app/mobile-first.module.css';
import deck from '@/app/app/team-deck.module.css';
import { ColumnColorDialog } from './ColumnColorDialog';
import { UiIcon } from './UiIcon';
import { columnColorStyle } from '@/lib/deck-colors';
import type { CSSProperties } from 'react';
import { useDeckReturnAnimation } from './useDeckReturnAnimation';
import { TeamAppCard } from './TeamAppCard';
import { cardSignal } from '@/lib/card-signal';
import { useLiveRefresh } from './useLiveRefresh';
import { type TeamDeckColumn as Column, type TeamDeckCard as Card, type TeamDeckBucket as ColumnCards } from '@/lib/team-deck-reader';
import { filmingDates } from '@/lib/filming-dates';
import { createDeckBoardReader } from '@/lib/deck-board-reader';
import { deckCollision } from '@/lib/deck-drag';
import { MuxLibrarySearch } from './MuxLibrarySearch';

type DropTargetData = { columnSourceId?: string };
type BoardSnapshot = { columns: { sourceId: string; name: string; cardsCount: number; color?: string | null }[]; cards: Card[]; clients: string[]; assignees: string[] };
const desktopColumnOpen = (column: Column) => !['triage', 'not now', 'done'].includes(column.name.toLowerCase());

function DraggableDeckCard({ card, done }: { card: Card; done: boolean }) {
  const signal = cardSignal(done ? { ...card, completedAt: card.completedAt || 'done' } : card);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({ id: card.id, data: { columnSourceId: card.columnSourceId, type: 'card' } });
  return <article ref={setNodeRef} className={`${styles.card} ${deck.card}${isDragging ? ` ${deck.dragging}` : ''}`} style={{ transform: CSS.Translate.toString(transform) }}><a href={`/app/deck?card=${encodeURIComponent(card.id)}${signal ? `&focus=${encodeURIComponent(signal.target)}` : ''}`}><b>{card.title}</b><small>{card.client || 'Internal'}{card.dueOn ? ` · Due ${card.dueOn}` : ''}</small>{signal && <span className={`production-card-signal is-${signal.kind}`} title={signal.kind === 'date' ? `Filming dates: ${filmingDates(card.filmingOn).join(', ')}` : signal.label}>{signal.label}</span>}</a><button className={deck.grabber} type="button" aria-label={`Drag ${card.title}`} {...attributes} {...listeners}><i /><i /><i /></button></article>;
}

function DeckColumn({ column, cards, isOpen, isDropTarget, activeDragColumnId, onToggle, onChangeColor, showScrollShadows }: { column: Column; cards: ColumnCards | undefined; isOpen: boolean; isDropTarget: boolean; activeDragColumnId: string; onToggle: (open: boolean) => void; onChangeColor: () => void; showScrollShadows: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    const element = scrollRef.current;
    if (!showScrollShadows || !isOpen || !element) return;
    const update = () => {
      const top = element.scrollTop > 1;
      const bottom = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
      setScrollEdges(current => current.top === top && current.bottom === bottom ? current : { top, bottom });
    };
    update();
    element.addEventListener('scroll', update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(element);
    const mutations = new MutationObserver(update);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    return () => { element.removeEventListener('scroll', update); resize.disconnect(); mutations.disconnect(); };
  }, [showScrollShadows, isOpen, cards?.items.length]);
  const { measureDroppableContainers } = useDndContext();
  const { isOver, setNodeRef } = useDroppable({ id: column.id, data: { columnSourceId: column.id, type: 'column', collapsed: !isOpen } });
  return <details ref={setNodeRef} onAnimationEnd={() => measureDroppableContainers([])} data-column-color={column.color || undefined} data-drag-source={activeDragColumnId === column.id || undefined} style={columnColorStyle(column.color) as CSSProperties} className={`${styles.column} ${mobile.lane} ${deck.column}${isOver || isDropTarget ? ` ${deck.dropTarget}` : ''}`} open={isOpen} onToggle={(event) => onToggle((event.currentTarget as HTMLDetailsElement).open)}><summary aria-label={`${column.name}, ${column.cardCount} cards`} title={`${isOpen ? 'Collapse' : 'Expand'} ${column.name}`}><h2>{column.name}<small>{column.cardCount}</small></h2><div className="deck-pwa-column-menu"><button type="button" aria-label={`Column options for ${column.name}`} aria-expanded={menuOpen} onClick={(event) => { event.preventDefault(); event.stopPropagation(); setMenuOpen((open) => !open); }}><UiIcon name="more" /></button>{menuOpen && <div role="menu"><button type="button" role="menuitem" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setMenuOpen(false); onChangeColor(); }}>Change color</button></div>}</div><span className={deck.railCount} aria-hidden="true">{column.cardCount}</span></summary><div className={deck.cardCanvas}><div ref={scrollRef} className={deck.cardList} tabIndex={showScrollShadows ? 0 : undefined} role={showScrollShadows ? 'region' : undefined} aria-label={showScrollShadows ? `${column.name} cards` : undefined}><SortableContext items={cards?.items.map(card => card.id) || []} strategy={verticalListSortingStrategy}>{cards?.items.map((card) => <DraggableDeckCard card={card} done={column.name.toLowerCase() === 'done'} key={card.id} />)}</SortableContext>{cards?.loading && <p className={styles.empty}>Loading cards…</p>}</div><div className={`production-column-scroll-shadow production-column-scroll-shadow-top ${deck.scrollShadow}`} data-visible={scrollEdges.top} aria-hidden="true" /><div className={`production-column-scroll-shadow production-column-scroll-shadow-bottom ${deck.scrollShadow}`} data-visible={scrollEdges.bottom} aria-hidden="true" /></div></details>;
}

export function TeamAppKanban() {
  const { boardRef, prepareReturn } = useDeckReturnAnimation();
  const [colorColumn, setColorColumn] = useState<Column | null>(null);
  const [columns, setColumns] = useState<Column[] | null>(null); const [cardsByColumn, setCardsByColumn] = useState<Record<string, ColumnCards>>({}); const [openColumns, setOpenColumns] = useState<Record<string, boolean>>({}); const [error, setError] = useState(''); const [cardId, setCardId] = useState(''); const [activeDragId, setActiveDragId] = useState(''); const [dropColumnId, setDropColumnId] = useState('');
  const [reader] = useState(() => createDeckBoardReader<BoardSnapshot>('/app/deck'));
  const appliedSnapshot = useRef<BoardSnapshot | null>(null);
  const writeEpoch = useRef(0);
  const [movingCard, setMovingCard] = useState(false);
  const [focusTarget, setFocusTarget] = useState('');
  const [compactTouch, setCompactTouch] = useState(false);
  const [desktopLayout, setDesktopLayout] = useState<boolean | null>(null);
  const [desktopOpenColumns, setDesktopOpenColumns] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  useEffect(() => { const query = matchMedia('(min-width: 981px)'); const update = () => setDesktopLayout(query.matches); update(); query.addEventListener('change', update); return () => query.removeEventListener('change', update); }, []);
  useEffect(() => { const query = matchMedia('(max-width: 980px) and (pointer: coarse)'); const update = () => setCompactTouch(query.matches); update(); query.addEventListener('change', update); return () => query.removeEventListener('change', update); }, []);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 7 } }));
  const touchSensors = useSensors(useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }), useSensor(MouseSensor, { activationConstraint: { distance: 7 } }));
  const loadBoard = useCallback(async (signal?: AbortSignal) => {
    const epoch = writeEpoch.current;
    const next = await reader(signal);
    if (!next || signal?.aborted || epoch !== writeEpoch.current) return;
    setError('');
    if (next === appliedSnapshot.current) return;
    appliedSnapshot.current = next;
    const buckets = Object.fromEntries(next.columns.map(column => [column.sourceId, {
      items: next.cards.filter(card => card.columnSourceId === column.sourceId), nextCursor: null,
    }]));
    setCardsByColumn(buckets);
    setColumns(next.columns.map(column => ({ id: column.sourceId, name: column.name, cardCount: column.cardsCount, color: column.color })));
  }, [reader]);
  useEffect(() => { const params = new URLSearchParams(location.search); setCardId(params.get('card') || ''); setFocusTarget(params.get('focus') || ''); }, []);
  useEffect(() => { const controller = new AbortController(); void loadBoard(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load The Deck.'); }); return () => controller.abort(); }, [loadBoard]);
  useLiveRefresh(loadBoard, Boolean(columns) && !cardId && !activeDragId && !movingCard && !colorColumn && !Object.values(cardsByColumn).some(bucket => bucket.loading));
  const cards = useMemo(() => Object.values(cardsByColumn).flatMap(bucket => bucket.items), [cardsByColumn]);
  const clientOptions = useMemo(() => [...new Set(cards.map(card => card.client?.trim()).filter((client): client is string => Boolean(client)))].sort((a, b) => a.localeCompare(b)), [cards]);
  const filteredCards = useMemo(() => {
    const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return cards.filter(card => {
      const client = card.client?.trim() || '';
      if (clientFilter && (clientFilter === '__no_client__' ? Boolean(client) : client !== clientFilter)) return false;
      const text = `${card.title} ${client}`.toLocaleLowerCase();
      return words.every(word => text.includes(word));
    });
  }, [cards, search, clientFilter]);
  const searchSuggestions = useMemo(() => [...new Set([...clientOptions, ...cards.map(card => card.title.trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b)).slice(0, 500), [cards, clientOptions]);
  function updateMobileSearch(value: string) {
    const client = clientOptions.find(name => name.localeCompare(value, undefined, { sensitivity: 'accent' }) === 0);
    setClientFilter(client || '');
    setSearch(client ? '' : value);
  }
  const filtering = Boolean(search.trim() || clientFilter);
  if (cardId) return <TeamAppCard id={cardId} focusTarget={focusTarget} />;
  const moveCard = async (event: DragEndEvent) => {
    const columnSourceId = (event.over?.data.current as DropTargetData | undefined)?.columnSourceId; const card = cards.find((item) => item.id === String(event.active.id)); if (!card || !columnSourceId || event.over?.id === event.active.id) return;
    const destination = (cardsByColumn[columnSourceId]?.items || []).filter(item => item.id !== card.id);
    const overIndex = destination.findIndex(item => item.id === event.over?.id);
    const sourceIndex = cardsByColumn[card.columnSourceId]?.items.findIndex(item => item.id === card.id) ?? -1;
    const originalOverIndex = cardsByColumn[columnSourceId]?.items.findIndex(item => item.id === event.over?.id) ?? -1;
    const beforeCardId = overIndex < 0 ? undefined : card.columnSourceId === columnSourceId && sourceIndex < originalOverIndex ? destination[overIndex + 1]?.id : destination[overIndex].id;
    writeEpoch.current++; setMovingCard(true);
    setError(''); try { const response = await fetch(`/api/internal/v1/cards/${encodeURIComponent(card.id)}/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ columnSourceId, beforeCardId, expectedUpdatedAt: card.updatedAt ?? '' }) }); const payload = await response.json(); if (!response.ok) throw new Error(payload.error?.message || 'Unable to move this card.'); const moved = ({ ...card, ...payload.data?.card, columnSourceId }) as Card;
      setCardsByColumn((current) => { const next = { ...current }; if (next[card.columnSourceId]) next[card.columnSourceId] = { ...next[card.columnSourceId], items: next[card.columnSourceId].items.filter((item) => item.id !== card.id) }; if (next[columnSourceId]) next[columnSourceId] = { ...next[columnSourceId], items: (() => { const items = next[columnSourceId].items.filter(item => item.id !== card.id); const index = beforeCardId ? items.findIndex(item => item.id === beforeCardId) : -1; items.splice(index < 0 ? items.length : index, 0, moved); return items; })() }; return next; }); if (payload.data?.counts) setColumns((current) => current?.map((column) => ({ ...column, cardCount: payload.data.counts[column.id] ?? column.cardCount })) || null);
      await loadBoard();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to move this card.'); }
    finally { setMovingCard(false); }
  };
  const activeDragCard = cards.find((card) => card.id === activeDragId);
  const splitDrag = compactTouch && Boolean(activeDragCard);
  return <section className={`${styles.page} ${styles.deckPage} ${deck.page}`}><header className={styles.header}><div><p className={styles.eyebrow}>Production workspace</p><h1 className={styles.title}>The Deck</h1></div></header>{columns && <form className={`production-board-filters ${deck.filters}`} role="search" aria-label="Search the Deck" onSubmit={event => event.preventDefault()}>
    {desktopLayout ? <><label className="production-board-search"><span>search</span><input type="search" value={search} placeholder="Search cards…" onChange={event => setSearch(event.target.value)} disabled={Boolean(activeDragId) || movingCard} /></label>
    <label className="production-board-client-filter"><span>client</span><select value={clientFilter} onChange={event => setClientFilter(event.target.value)} disabled={Boolean(activeDragId) || movingCard}><option value="">All clients</option><option value="__no_client__">No client</option>{clientOptions.map(client => <option key={client} value={client}>{client}</option>)}</select></label></> : <MuxLibrarySearch label="Search cards or clients" placeholder="Search a card or client" itemLabel="Card" theme="light" disabled={Boolean(activeDragId) || movingCard} value={[search, clientFilter === '__no_client__' ? 'No client' : clientFilter].filter(Boolean).join(' ')} suggestions={searchSuggestions} clients={clientOptions} onChange={updateMobileSearch} />}
    <span className="production-board-filter-count" role="status">{filtering ? `${filteredCards.length} of ${cards.length} cards` : `${cards.length} cards`}</span>
    {filtering && <button type="button" className="production-board-clear-filters" onClick={() => { setSearch(''); setClientFilter(''); }}>Clear filters</button>}
  </form>}{filtering && !filteredCards.length && <p className={deck.noResults}>No cards match your search and client filter.</p>}{error ? <p className={styles.empty}>{error}</p> : !columns ? <p className={styles.empty}>Loading The Deck…</p> : <DndContext sensors={compactTouch ? touchSensors : sensors} measuring={splitDrag ? { droppable: { strategy: MeasuringStrategy.Always } } : undefined} autoScroll={splitDrag ? { canScroll: element => element.classList.contains(deck.cardList), threshold: { x: 0, y: .2 } } : undefined} collisionDetection={desktopLayout ? deckCollision : args => { const hits = pointerWithin(args); const cardHits = hits.filter(hit => hit.id !== args.active.id && args.droppableContainers.find(container => container.id === hit.id)?.data.current?.type === 'card'); return cardHits.length ? cardHits : hits.some(hit => hit.id === args.active.id) ? hits.filter(hit => hit.id === args.active.id) : hits; }} onDragStart={(event) => { writeEpoch.current++; setActiveDragId(String(event.active.id)); setDropColumnId(''); }} onDragOver={(event: DragOverEvent) => setDropColumnId(((event.over?.data.current as DropTargetData | undefined)?.columnSourceId) || '')} onDragCancel={() => { prepareReturn(splitDrag); setActiveDragId(''); setDropColumnId(''); }} onDragEnd={(event) => { prepareReturn(splitDrag); setActiveDragId(''); setDropColumnId(''); void moveCard(event); }}><div ref={boardRef} className={`${styles.board} ${deck.board}${splitDrag ? ` ${deck.splitDrag}` : ''}`} role="region" aria-label="The Deck" tabIndex={0} style={splitDrag ? { gridTemplateRows: `repeat(${Math.max(1, columns.length - 1)}, minmax(0, 1fr))` } : desktopLayout ? { gridTemplateColumns: columns.map(column => (desktopOpenColumns[column.id] ?? desktopColumnOpen(column)) ? 'minmax(240px, 1fr)' : '58px').join(' ') } : undefined}>{columns.map((column) => { const isOpen = splitDrag ? column.id === activeDragCard?.columnSourceId : desktopLayout ? desktopOpenColumns[column.id] ?? desktopColumnOpen(column) : openColumns[column.id] ?? ['in progress', 'edit'].includes(column.name.toLowerCase()); return <DeckColumn column={filtering ? { ...column, cardCount: filteredCards.filter(card => card.columnSourceId === column.id).length } : column} cards={{ ...cardsByColumn[column.id], items: filteredCards.filter(card => card.columnSourceId === column.id), nextCursor: null }} isOpen={isOpen} showScrollShadows={Boolean(desktopLayout)} isDropTarget={dropColumnId === column.id} activeDragColumnId={activeDragCard?.columnSourceId || ''} onToggle={(open) => { if (splitDrag) return; (desktopLayout ? setDesktopOpenColumns : setOpenColumns)((current) => ({ ...current, [column.id]: open })); }} onChangeColor={() => setColorColumn(column)} key={column.id} />; })}</div><DragOverlay dropAnimation={null} zIndex={1200}>{activeDragCard && <article className={`${styles.card} ${deck.dragOverlay}`}><b>{activeDragCard.title}</b><small>{activeDragCard.client || 'Internal'}</small></article>}</DragOverlay></DndContext>}{colorColumn && <ColumnColorDialog columnId={colorColumn.id} name={colorColumn.name} color={colorColumn.color} onClose={() => setColorColumn(null)} onSaved={(color) => { writeEpoch.current++; setColumns((current) => current?.map((column) => column.id === colorColumn.id ? { ...column, color } : column) || null); }} />}</section>;
}
