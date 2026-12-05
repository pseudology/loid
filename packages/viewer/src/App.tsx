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

export function App() {
  const [bundle, setBundle] = useState<KbBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [step, setStep] = useState<Step | null>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  useEffect(() => {
    fetch('/kb-bundle.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} — run \`pnpm validate\` first`);
        return r.json() as Promise<KbBundle>;
      })
      .then((b) => {
        setBundle(b);
        setSelectedId(b.playbooks[0]?.id ?? '');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const playbook: Playbook | undefined = useMemo(
    () => bundle?.playbooks.find((p) => p.id === selectedId),
    [bundle, selectedId],
  );

  useEffect(() => {
    if (!playbook) return;
    const { nodes: n, edges: e } = toGraph(playbook);
    setNodes(n);
    setEdges(e);
    setStep(null);
  }, [playbook, setNodes, setEdges]);

  const onNodeClick = useCallback((_: unknown, node: Node) => {
    const data = node.data as { step?: Step; portalTo?: string };
    if (data.portalTo) {
      setSelectedId(data.portalTo); // jump through the portal to the target playbook
      return;
    }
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

  if (!bundle || !playbook) {
    return <div className="fullscreen center muted">Loading kb-bundle.json…</div>;
  }

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">grimoire</span>
        <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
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
      </header>

      <div className="body">
        <div className="graph">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={onNodeClick}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#1b2430" gap={18} />
            <MiniMap pannable zoomable maskColor="rgba(0,0,0,0.6)" />
            <Controls />
          </ReactFlow>
        </div>

        <aside className="inspector">
          {step ? <StepDetail step={step} /> : <PlaybookDetail playbook={playbook} />}
        </aside>
      </div>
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
