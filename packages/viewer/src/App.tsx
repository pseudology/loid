import { useEffect, useMemo, useRef, useState } from 'react';
import { CommandPalette } from './CommandPalette.tsx';
import { ArrowLeftIcon, SearchIcon } from './icons.tsx';
import { isLabVerified, isTextbook, pillarNamespace, pillarOf } from './model.ts';
import { PlaybookView } from './PlaybookView.tsx';
import { SurfaceMap } from './SurfaceMap.tsx';
import type { KbBundle, Playbook } from './types.ts';

interface Route {
  id: string | null;
  step: string | null;
}

/** #/playbook/<id>[/<step>] opens a playbook's decision listing; anything else is the Surface Map. */
const parseRoute = (): Route => {
  const m = /^#\/playbook\/([^/]+)(?:\/(.+))?$/.exec(window.location.hash);
  return m ? { id: decodeURIComponent(m[1]!), step: m[2] ? decodeURIComponent(m[2]) : null } : { id: null, step: null };
};

const goMap = () => {
  window.location.hash = '/';
};

export function App() {
  const [bundle, setBundle] = useState<KbBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parseRoute);
  const [showTextbook, setShowTextbook] = useState(false);
  const [query, setQuery] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [status, setStatus] = useState<Playbook | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/kb-bundle.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}: run \`pnpm validate\` to generate it`);
        return r.json() as Promise<KbBundle>;
      })
      .then(setBundle)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    const sync = () => {
      setRoute(parseRoute());
      setStatus(null);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const playbook = useMemo(
    () => (route.id ? (bundle?.playbooks.find((p) => p.id === route.id) ?? null) : null),
    [bundle, route.id],
  );

  // a textbook playbook opened by link: show textbook on the map when returning to it
  useEffect(() => {
    if (playbook && isTextbook(playbook)) setShowTextbook(true);
  }, [playbook]);

  useEffect(() => {
    document.title = playbook ? `${playbook.id} · Grimoire` : 'Grimoire · Surface map';
  }, [playbook]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && /INPUT|TEXTAREA/.test(t.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (paletteOpen) return;
      if (e.key === 'Escape') {
        if (route.id) {
          e.preventDefault();
          goMap();
        } else if (typing || query) {
          setQuery('');
          filterRef.current?.blur();
        }
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!route.id && e.key === '/') {
        e.preventDefault();
        filterRef.current?.focus();
      } else if (!route.id && e.key === 't') {
        setShowTextbook((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, route.id, query]);

  if (error) {
    return (
      <div className="fullscreen">
        <div className="fail">
          <div className="eyebrow">bundle load failure</div>
          <h1>Could not load /kb-bundle.json</h1>
          <p>{error}</p>
          <pre>pnpm validate &amp;&amp; pnpm viewer</pre>
        </div>
      </div>
    );
  }
  if (!bundle) {
    return (
      <div className="fullscreen">
        <div className="loading">loading /kb-bundle.json …</div>
      </div>
    );
  }

  const textbookCount = bundle.playbooks.filter(isTextbook).length;
  const pillar = playbook ? pillarOf(playbook) : null;

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/" className="brand" aria-label="Grimoire, Surface map">
          <Sigil />
          <span className="brand-name">grimoire</span>
        </a>

        <nav className="crumbs" aria-label="Location">
          {playbook ? (
            <>
              <a href="#/" className="back" title="Back to Surface map (Esc)">
                <ArrowLeftIcon size={13} />
                <span>Surface map</span>
                <kbd>Esc</kbd>
              </a>
              <span className="crumb-sep">/</span>
              <code className="crumb-dim">{pillar ? pillarNamespace(pillar) : ''}</code>
              <span className="crumb-sep">/</span>
              <code className="crumb-cur">{playbook.id}</code>
            </>
          ) : (
            <span className="crumb-cur crumb-title">Surface map</span>
          )}
        </nav>

        <span className="spacer" />

        {!playbook && (
          <>
            <label className="filter">
              <SearchIcon size={13} />
              <span className="sr-only">Filter playbooks</span>
              <input
                ref={filterRef}
                type="search"
                placeholder="filter: id, signal, tag"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {!query && <kbd>/</kbd>}
            </label>
            <button
              type="button"
              role="switch"
              aria-checked={showTextbook}
              className={`switch${showTextbook ? ' is-on' : ''}`}
              onClick={() => setShowTextbook((v) => !v)}
              title="Textbook playbooks are opt-in, as in kb_search (T)"
            >
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
              textbook <span className="switch-n">{textbookCount}</span>
            </button>
          </>
        )}

        <button type="button" className="jump" onClick={() => setPaletteOpen(true)} title="Jump to playbook (⌘K)">
          <span>jump to playbook</span>
          <kbd>⌘K</kbd>
        </button>
      </header>

      {route.id && !playbook ? (
        <div className="fullscreen">
          <div className="fail">
            <div className="eyebrow">not in bundle</div>
            <h1>
              No playbook <code>{route.id}</code>
            </h1>
            <p>
              <a href="#/">Back to the Surface map</a>
            </p>
          </div>
        </div>
      ) : playbook ? (
        <PlaybookView key={playbook.id} playbook={playbook} bundle={bundle} focusStep={route.step} />
      ) : (
        <main className="map-scroll" aria-label="Surface map">
          <SurfaceMap
            bundle={bundle}
            showTextbook={showTextbook}
            onShowTextbook={setShowTextbook}
            query={query}
            onStatus={setStatus}
          />
        </main>
      )}

      <footer className="statusline" aria-live="polite">
        {playbook ? (
          <>
            <span className={`sl-mode ${isLabVerified(playbook) ? 'sl-ok' : 'sl-tb'}`}>
              {isTextbook(playbook) ? 'TEXTBOOK' : 'CORE'}
            </span>
            <span>{playbook.steps.length} steps</span>
            <span>{playbook.variables?.length ?? 0} vars</span>
            <span>{playbook.surface?.required_signals?.length ?? 0} signals</span>
            <span className="spacer" />
            <span className="sl-keys">
              <kbd>j</kbd>
              <kbd>k</kbd> step <kbd>Esc</kbd> map <kbd>⌘K</kbd> jump
            </span>
          </>
        ) : status ? (
          <>
            <span className={`sl-mode ${isLabVerified(status) ? 'sl-ok' : 'sl-tb'}`}>
              {isTextbook(status) ? 'TEXTBOOK' : 'CORE'}
            </span>
            <code className="sl-id">{status.id}</code>
            <span className="sl-summary">{status.summary.trim()}</span>
          </>
        ) : (
          <>
            <span className="sl-mode">MAP</span>
            <span>
              {bundle.count} playbooks · bundle schema {bundle.schema_version} · generated{' '}
              {bundle.generated_at.slice(0, 16).replace('T', ' ')}Z
            </span>
            <span className="spacer" />
            <span className="sl-keys">
              <kbd>/</kbd> filter <kbd>T</kbd> textbook <kbd>⌘K</kbd> jump <kbd>↵</kbd> open
            </span>
          </>
        )}
      </footer>

      <CommandPalette
        open={paletteOpen}
        playbooks={bundle.playbooks}
        currentId={playbook?.id ?? null}
        onClose={() => setPaletteOpen(false)}
        onSelect={(id) => {
          window.location.hash = `/playbook/${encodeURIComponent(id)}`;
        }}
      />
    </div>
  );
}

/** The mark: a ruled square with a branch, i.e. a page of the manual that forks. */
function Sigil() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="sigil">
      <rect x="1.5" y="1.5" width="15" height="15" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5 4.5v9M5 8.5h3.5a2 2 0 0 1 2 2V13.5M5 6.5h7" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12.5" cy="6.5" r="1.3" fill="var(--ok)" />
    </svg>
  );
}
