'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import styles from './MuxLibrarySearch.module.css';

export function MuxLibrarySearch({ value, suggestions, clients, onChange, label = 'Search titles or clients', placeholder = 'Search a title or client', itemLabel = 'Title', theme, disabled = false }: {
  value: string;
  suggestions: string[];
  clients: string[];
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  itemLabel?: string;
  theme?: 'light' | 'dark';
  disabled?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeValue, setActiveValue] = useState<string | null>(null);
  const term = value.trim().toLocaleLowerCase();
  const matching = useMemo(() => suggestions.filter(item => item.toLocaleLowerCase().includes(term))
    .sort((a, b) => Number(b.toLocaleLowerCase().startsWith(term)) - Number(a.toLocaleLowerCase().startsWith(term)) || a.localeCompare(b))
    .slice(0, 8), [suggestions, term]);
  const clientNames = useMemo(() => new Set(clients.map(name => name.toLocaleLowerCase())), [clients]);
  const expanded = open && matching.length > 0;
  const activeIndex = matching.findIndex(item => item === activeValue);

  useEffect(() => {
    if (expanded) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeValue, expanded]);

  function choose(suggestion: string) {
    input.current?.focus({ preventScroll: true });
    onChange(suggestion);
    setOpen(false);
    setActiveValue(null);
  }

  return <div className={`${styles.search} mux-search`} data-theme={theme} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
      setActiveValue(null);
    }
  }}>
    <label htmlFor={id}><span>{label}</span></label>
    <input ref={input} className={styles.input} id={id} role="combobox" aria-autocomplete="list" aria-expanded={expanded}
      aria-controls={expanded ? `${id}-suggestions` : undefined}
      aria-activedescendant={expanded && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
      autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
      value={value} disabled={disabled} onFocus={() => setOpen(true)} placeholder={placeholder}
      onChange={event => { onChange(event.target.value); setOpen(true); setActiveValue(null); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matching.length) {
          event.preventDefault();
          const next = !expanded || activeIndex < 0 ? event.key === 'ArrowDown' ? 0 : matching.length - 1
            : (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length;
          setOpen(true);
          setActiveValue(matching[next]);
        } else if (event.key === 'Enter') {
          if (expanded && activeIndex >= 0) { event.preventDefault(); choose(matching[activeIndex]); }
          else setOpen(false);
        } else if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          setActiveValue(null);
        } else if (event.key === 'Tab') {
          setOpen(false);
          setActiveValue(null);
        }
      }} />
    {expanded && <div className={styles.panel}>
      <div className={styles.caption}>Suggestions<small>{itemLabel === 'Card' ? 'Cards' : 'Titles'} &amp; clients</small></div>
      <div ref={list} id={`${id}-suggestions`} role="listbox" aria-label="Search suggestions" className={styles.list}>
        {matching.map((suggestion, index) => {
          const start = term ? suggestion.toLocaleLowerCase().indexOf(term) : -1;
          return <button type="button" role="option" tabIndex={-1} key={suggestion} id={`${id}-option-${index}`}
            className={styles.option} aria-selected={index === activeIndex}
            onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActiveValue(suggestion)}
            onClick={() => choose(suggestion)}>
            <span>{start < 0 ? suggestion : <>{suggestion.slice(0, start)}<mark>{suggestion.slice(start, start + term.length)}</mark>{suggestion.slice(start + term.length)}</>}</span>
            <small>{clientNames.has(suggestion.toLocaleLowerCase()) ? 'Client' : itemLabel}</small>
          </button>;
        })}
      </div>
    </div>}
  </div>;
}
