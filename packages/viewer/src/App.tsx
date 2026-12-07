import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
} from '@xyflow/react';
import type { KbBundle, Playbook, Step } from './types.ts';
import { toGraph, IMPACT_COLOR } from './layout.ts';
import { groupByPillar, isTextbook, toSurfaceGraph } from './surface.ts';

/** #/playbook/<id> opens a playbook's step graph; anything else is the Surface Map. */
const routeId = (): string | null => {
  const m = /^#\/playbook\/(.+)$/.exec(window.location.hash);
  return m ? decodeURIComponent(m[1]!) : null;
};
const openPlaybook = (id: string | null): void => {
  window.location.hash = id ? `/playbook/${encodeURIComponent(id)}` : '/';
};

export function App() {
  const [bundle, setBundle] = useState<KbBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(routeId);
  const [showTextbook, setShowTextbook] = useState(false);
  const [step, setStep] = useState<Step | null>(null);

  // the hash is the source of truth, so browser back/forward moves between map and playbooks
  useEffect(() => {
    const sync = () => setSelectedId(routeId());
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && routeId()) openPlaybook(null);
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('keydown', esc);
    };
  }, []);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  useEffect(() => {
    fetch('/kb-bundle.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} — run \`pnpm validate\` first`);
        return r.json() as Promise<KbBundle>;
      })
      .then((b) => setBundle(b))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const playbook: Playbook | undefined = useMemo(
    () => bundle?.playbooks.find((p) => p.id === selectedId),
    [bundle, selectedId],
  );

  useEffect(() => {
    if (!bundle) return;
    const { nodes: n, edges: e } = playbook ? toGraph(playbook) : toSurfaceGraph(bundle, showTextbook);
    setNodes(n);
    setEdges(e);
    setStep(null);
  }, [bundle, playbook, showTextbook, setNodes, setEdges]);

  const onNodeClick = useCallback((_: unknown, node: Node) => {
    const data = node.data as { step?: Step; portalTo?: string; playbookId?: string };
    if (data.playbookId) return openPlaybook(data.playbookId); // map -> drill into the step graph
    if (data.portalTo) return openPlaybook(data.portalTo); // jump through the portal to the target playbook
    setStep(data.step ?? null);
  }, []);

  if (error) {
    return (
      <div className="fullscreen center">
        <div className="panel">
          <h2>Could not load bundle</h2>
          <p className="muted">{error}</p>
          <pre>pnpm validate && pnpm viewer</pre>
        </div>
      </div>
    );
  }

  if (!bundle) {
    return <div className="fullscreen center muted">Loading kb-bundle.json…</div>;
  }
  const textbookCount = bundle.playbooks.filter(isTextbook).length;

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => openPlaybook(null)} title="Surface map">
          grimoire
        </button>
        {playbook ? (
          <>
            <button className="back" onClick={() => openPlaybook(null)} title="Back to the Surface Map (Esc)">
              ← Surface map
            </button>
            <select value={playbook.id} onChange={(e) => openPlaybook(e.target.value)}>
              {bundle.playbooks.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id} — {p.title}
                </option>
              ))}
            </select>
            <span className="legend">
              <i className="dot" style={{ background: '#16a34a' }} /> on_success
              <i className="dot" style={{ background: '#ef4444' }} /> on_failure
              <i className="dot" style={{ background: '#6b7280' }} /> on_completion
              <i className="dot" style={{ background: '#7c3aed' }} /> handoff
            </span>
            <span className="spacer" />
            <span className={`prov ${playbook.verified_against.provenance}`}>
              {playbook.verified_against.provenance}
            </span>
          </>
        ) : (
          <>
            <span className="view-title">Surface map</span>
            <label className="toggle">
              <input type="checkbox" checked={showTextbook} onChange={(e) => setShowTextbook(e.target.checked)} />
              show textbook ({textbookCount})
            </label>
            <span className="legend">
              <i className="dot" style={{ background: '#16a34a' }} /> lab_verified
              <i className="dot" style={{ background: '#f59e0b' }} /> not lab-verified
              <i className="dash" /> textbook
              <i className="dash purple" /> handoff
            </span>
          </>
        )}
      </header>

      <div className="body">
        <div className="graph">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={onNodeClick}
            key={playbook ? `pb:${playbook.id}` : `map:${showTextbook}`}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#1b2430" gap={18} />
            <MiniMap pannable zoomable maskColor="rgba(0,0,0,0.6)" />
            <Controls />
          </ReactFlow>
        </div>

        <aside className="inspector">
          {!playbook ? (
            <SurfaceDetail bundle={bundle} showTextbook={showTextbook} />
          ) : step ? (
            <StepDetail step={step} />
          ) : (
            <PlaybookDetail playbook={playbook} />
          )}
        </aside>
      </div>
    </div>
  );
}

function SurfaceDetail({ bundle, showTextbook }: { bundle: KbBundle; showTextbook: boolean }) {
  const core = bundle.playbooks.filter((p) => !isTextbook(p));
  const verified = core.filter((p) => p.verified_against.provenance === 'lab_verified').length;
  return (
    <div>
      <h2>Surface map</h2>
      <p className="muted">
        {core.length} core playbooks ({verified} lab_verified) and {bundle.playbooks.length - core.length} textbook,
        grouped by the first signal family the agent would observe. Textbook playbooks are hidden by default, as in{' '}
        <code>kb_search</code>.
      </p>
      {groupByPillar(bundle, showTextbook).map((g) => (
        <Field key={g.pillar.id} label={`${g.pillar.label} · ${g.shown.length}`}>
          <ul className="tight">
            {g.shown.map((pb) => (
              <li key={pb.id}>
                <a href={`#/playbook/${encodeURIComponent(pb.id)}`}>{pb.title}</a>
              </li>
            ))}
            {g.hiddenTextbook > 0 && <li className="muted">+{g.hiddenTextbook} textbook hidden</li>}
          </ul>
        </Field>
      ))}
      <p className="hint">Click a playbook to open its step graph. Esc or ← Surface map comes back.</p>
    </div>
  );
}

function PlaybookDetail({ playbook }: { playbook: Playbook }) {
  return (
    <div>
      <h2>{playbook.title}</h2>
      <p className="muted">{playbook.summary}</p>
      <Field label="target">
        <code>{playbook.target.kind}</code>
      </Field>
      {playbook.surface?.required_signals && (
        <Field label="required signals">
          <ul className="tight">
            {playbook.surface.required_signals.map((s) => (
              <li key={s}>
                <code>{s}</code>
              </li>
            ))}
          </ul>
        </Field>
      )}
      {playbook.variables && (
        <Field label="variables">
          <ul className="tight">
            {playbook.variables.map((v) => (
              <li key={v.name}>
                <code>{v.name}</code>
                <span className="muted">
                  {' '}
                  {v.type}
                  {v.external ? ' · external' : ''}
                </span>
              </li>
            ))}
          </ul>
        </Field>
      )}
      <p className="hint">Click a node to inspect its step.</p>
    </div>
  );
}

function StepDetail({ step }: { step: Step }) {
  return (
    <div>
      <div className="step-head">
        <code className="step-id">{step.id}</code>
        <span className="impact" style={{ color: IMPACT_COLOR[step.impact] }}>
          {step.impact}
        </span>
      </div>
      <p>{step.intent}</p>

      {step.consumes && (
        <Field label="consumes">
          {step.consumes.map((c) => (
            <code key={c} className="chip in">
              {c}
            </code>
          ))}
        </Field>
      )}

      {step.captures && (
        <Field label="captures">
          {step.captures.map((c) => (
            <code key={c.name} className="chip out">
              {c.name}
            </code>
          ))}
        </Field>
      )}

      {step.session && (
        <Field label="session">
          <code>{step.session.opens ? `opens ${step.session.opens}` : `continues ${step.session.continues}`}</code>
        </Field>
      )}

      {step.success_indicators && (
        <Field label="success indicators">
          <ul className="tight">
            {step.success_indicators.map((si, i) => (
              <li key={i}>
                <code>{si.kind}</code> <span className="muted">· {si.confidence}</span>
              </li>
            ))}
          </ul>
        </Field>
      )}

      {step.payloads && (
        <Field label="payloads">
          {step.payloads.map((p, i) => (
            <pre key={i}>{p}</pre>
          ))}
        </Field>
      )}

      {step.notes && (
        <Field label="notes">
          <p className="muted">{step.notes}</p>
        </Field>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      <div className="field-body">{children}</div>
    </div>
  );
}
