import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRightIcon, SearchIcon } from './icons.tsx';
import { isLabVerified, isTextbook, matches, pillarNamespace, pillarOf } from './model.ts';
import type { Playbook } from './types.ts';

export function CommandPalette({
  open,
  playbooks,
  currentId,
  onClose,
  onSelect,
}: {
  open: boolean;
  playbooks: Playbook[];
  currentId: string | null;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(t);
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? playbooks.filter((pb) => matches(pb, q)) : playbooks;
    // Sort core verified first, then textbook
    return [...list].sort((a, b) => {
      const aTb = isTextbook(a) ? 1 : 0;
      const bTb = isTextbook(b) ? 1 : 0;
      if (aTb !== bTb) return aTb - bTb;
      return a.id.localeCompare(b.id);
    });
  }, [playbooks, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  useEffect(() => {
    document.querySelector('.cmd-item.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const pick = (id: string) => {
    onSelect(id);
    onClose();
  };

  return (
    <div className="cmd-backdrop" onMouseDown={onClose}>
      <div className="cmd-modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Jump to playbook">
        <div className="cmd-input-row">
          <SearchIcon size={15} className="cmd-icon" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-input"
            placeholder="Jump to playbook: id, signal, tag, CVE…"
            aria-label="Search playbooks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(results.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === 'Enter' && results[cursor]) {
                e.preventDefault();
                pick(results[cursor]!.id);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>

        <div className="cmd-list" role="listbox" aria-label="Playbooks">
          {results.length === 0 ? (
            <div className="cmd-empty">No playbooks matching “{query}”.</div>
          ) : (
            results.map((pb, idx) => {
              const verified = isLabVerified(pb);
              const textbook = isTextbook(pb);
              const pillar = pillarOf(pb);
              const handoffs = pb.steps.reduce((n, s) => n + (s.pivots?.handoffs?.length ?? 0), 0);
              const active = idx === cursor;
              const isCurrent = pb.id === currentId;
              return (
                <button
                  type="button"
                  key={pb.id}
                  className={`cmd-item${active ? ' is-active' : ''}${isCurrent ? ' is-current' : ''}`}
                  aria-selected={active}
                  role="option"
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => pick(pb.id)}
                >
                  <div className="cmd-item-top">
                    <code className="cmd-item-id">{pb.id}</code>
                    <span className="spacer" />
                    {handoffs > 0 && (
                      <span className="cmd-ho" title={`${handoffs} handoffs`}>
                        <ArrowUpRightIcon size={11} />
                        {handoffs}
                      </span>
                    )}
                    <code className="cmd-item-pillar">{pillarNamespace(pillar)}</code>
                    {verified ? (
                      <span className="prov prov-ok">LAB</span>
                    ) : textbook ? (
                      <span className="prov prov-tb">TEXTBOOK</span>
                    ) : (
                      <span className="prov prov-un">UNVERIFIED</span>
                    )}
                  </div>
                  <div className="cmd-item-title">{pb.title}</div>
                </button>
              );
            })
          )}
        </div>

        <div className="cmd-foot">
          <span>
            <kbd>↑↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> open playbook
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
          <span className="spacer" />
          <span>{results.length} playbooks</span>
        </div>
      </div>
    </div>
  );
}
