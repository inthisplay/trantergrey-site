'use client';

import type { MatchedMuxLibraryAsset } from '@/lib/mux-matching';
import { Check, Cancel, ExternalLink, Plus } from 'pixelarticons/react';

export function MuxDeckBadge({ assets, onAdd }: { assets: MatchedMuxLibraryAsset[]; onAdd: (asset: MatchedMuxLibraryAsset) => void }) {
  if (!assets.length || assets.some(asset => asset.deckPlacements === undefined)) return null;
  const placed = assets.filter(asset => asset.deckPlacements!.length > 0);
  const missing = assets.filter(asset => !asset.deckPlacements!.length);
  const cards = [...new Map(placed.flatMap(asset => asset.deckPlacements!).map(card => [card.cardId, card])).values()];
  const description = !placed.length ? 'Not on Deck' : missing.length ? `${placed.length} of ${assets.length} videos on Deck` : 'On Deck';
  const className = `mux-deck-badge ${missing.length ? 'mux-deck-badge--missing' : 'mux-deck-badge--placed'}`;
  const content = <>{missing.length ? <Cancel aria-hidden="true" /> : <Check aria-hidden="true" />}<span>Deck</span></>;
  const href = (cardId: string) => `/app/deck?card=${encodeURIComponent(cardId)}`;
  if (cards.length === 1 && !missing.length) return <a className={className} href={href(cards[0].cardId)} aria-label={`${description}: open ${cards[0].title}`} title={`Open ${cards[0].title}`}>{content}</a>;
  if (assets.length === 1 && !placed.length) return <button type="button" className={className} aria-label="Not on Deck: add this video to a card" title="Add this video to a Deck card" onClick={() => onAdd(assets[0])}>{content}</button>;
  return <details className="mux-deck-placement-menu" onPointerDown={event => event.stopPropagation()}>
    <summary className={className} aria-label={`${description}: view placements`} title={description}>{content}</summary>
    <div className="mux-deck-placement-options">
      {cards.map(card => <a key={card.cardId} href={href(card.cardId)}><ExternalLink aria-hidden="true" />{card.title}</a>)}
      {missing.map(asset => <button type="button" key={asset.id} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onAdd(asset); }}><Plus aria-hidden="true" />Add {asset.title} to Deck</button>)}
    </div>
  </details>;
}
