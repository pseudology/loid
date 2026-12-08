import { useEffect, useMemo, useRef, useState } from 'react';
import { CommandPalette } from './CommandPalette.tsx';
import { ArrowLeftIcon, ListIcon, OrbitIcon, SearchIcon } from './icons.tsx';
import { groupByPillar, isLabVerified, isTextbook, pillarNamespace, pillarOf } from './model.ts';
import { PlaybookView } from './PlaybookView.tsx';
import { SurfaceMap, type MapView } from './SurfaceMap.tsx';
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
  // ?view=graph|list overrides the remembered view (for shared links)
  const [view, setView] = useState<MapView>(() => {
    const v = new URLSearchParams(window.location.search).get('view') ?? window.localStorage.getItem('grimoire.view');
    return v === 'graph' ? 'graph' : 'list';
  });
  const [pillar, setPillar] = useState<string | null>(null);
  useEffect(() => window.localStorage.setItem('grimoire.view', view), [view]);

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
      } else if (!route.id && e.key === 'g') {
        setView((v) => (v === 'list' ? 'graph' : 'list'));
      } else if (!route.id && bundle && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const ids = [null, ...groupByPillar(bundle.playbooks, showTextbook).map((g) => g.pillar.id)];
        setPillar((cur) => {
          const i = ids.indexOf(cur);
          return ids[(i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length] ?? null;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, route.id, query, bundle, showTextbook]);

  if (error) {
    return (
      <div className="fullscreen">
        <div className="fail">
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
        <div className="loading" role="status">
          <span className="loading-ring" aria-hidden="true" />
          Loading /kb-bundle.json
        </div>
      </div>
    );
  }

  const textbookCount = bundle.playbooks.filter(isTextbook).length;
  const pbPillar = playbook ? pillarOf(playbook) : null;

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/" className="brand" aria-label="grimoire, Surface map">
          grimoire
        </a>

        <nav className="crumbs" aria-label="Location">
          {playbook ? (
            <>
              <a href="#/" className="back" title="Back to Surface map (Esc)">
                <ArrowLeftIcon size={13} />
                <span>Surface map</span>
                <kbd>Esc</kbd>
              </a>
              <code className="crumb-dim">{pbPillar ? pillarNamespace(pbPillar) : ''}</code>
              <span className="crumb-sep" aria-hidden="true" />
              <code className="crumb-cur">{playbook.id}</code>
            </>
          ) : (
            <>
              <span className="crumb-cur crumb-title">Surface map</span>
              <div className="seg" role="radiogroup" aria-label="Map view (G)">
                <button
                  type="button"
                  role="radio"
                  aria-checked={view === 'list'}
                  className={view === 'list' ? 'is-on' : ''}
                  onClick={() => setView('list')}
                >
                  <ListIcon size={13} /> List
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={view === 'graph'}
                  className={view === 'graph' ? 'is-on' : ''}
                  onClick={() => setView('graph')}
                >
                  <OrbitIcon size={13} /> Graph
                </button>
              </div>
            </>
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
                placeholder={`Filter ${bundle.count} playbooks: id, signal, tag, CVE`}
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
          <span className="jump-label">Jump to playbook</span>
          <kbd>⌘K</kbd>
        </button>
      </header>

      {route.id && !playbook ? (
        <div className="fullscreen">
          <div className="fail">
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
            view={view}
            showTextbook={showTextbook}
            onShowTextbook={setShowTextbook}
            query={query}
            onQuery={setQuery}
            pillar={pillar}
            onPillar={setPillar}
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
              <kbd>/</kbd> filter <kbd>j</kbd>
              <kbd>k</kbd> move <kbd>←</kbd>
              <kbd>→</kbd> pillar <kbd>G</kbd> {view === 'list' ? 'graph' : 'list'} <kbd>T</kbd> textbook <kbd>⌘K</kbd>{' '}
              jump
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
