import { UiIcon } from './UiIcon';

type Props = {
  createdAt?: string | null;
  updatedAt?: string | null;
  commentsCount?: number;
  muxAddedAt?: string | null;
  galleryAddedAt?: string | null;
  dateTone?: string;
};

function cardTimestamp(value?: string | null) {
  if (!value) return null;
  // Historical imports may contain calendar dates without a time component.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function DeckCardMeta({ createdAt, updatedAt, commentsCount = 0, muxAddedAt, galleryAddedAt, dateTone = '' }: Props) {
  const created = cardTimestamp(createdAt);
  const updated = cardTimestamp(updatedAt);
  const isUpdated = updated && (!created || updated > created);
  const date = isUpdated ? updated : created;
  const dateLabel = isUpdated ? 'Updated' : 'Created';
  const comments = Math.max(0, Number(commentsCount) || 0);
  if (!date && !comments && !muxAddedAt && !galleryAddedAt) return null;
  const shortDate = date ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }).format(date) : '';
  const fullDate = date ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }).format(date) : '';

  return <div className="production-card-meta">
    <span className="production-card-indicators">
      {comments > 0 && <span className="production-card-indicator" aria-label={`${comments} comment${comments === 1 ? '' : 's'}`} title={`${comments} comment${comments === 1 ? '' : 's'}`}><UiIcon name="comment" /><span>{comments}</span></span>}
      {muxAddedAt && <span className="production-card-indicator" aria-label="Mux video added" title="Mux video added"><UiIcon name="video" /></span>}
      {galleryAddedAt && <span className="production-card-indicator" aria-label="Casting options added" title="Casting options added"><UiIcon name="user" /></span>}
    </span>
    {date && <time className={`production-card-date${isUpdated ? ` production-card-updated${dateTone}` : ''}`} dateTime={date.toISOString()} aria-label={`${dateLabel} ${fullDate}`}>
      <span className="production-card-date-label" aria-hidden="true">{dateLabel}</span>
      {shortDate}
    </time>}
  </div>;
}
