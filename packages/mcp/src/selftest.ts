/**
 * Engine regression checks (no network, no model): strict schema validation, AND-semantics
 * surface matching, the payloads_only verification contract, and handoff clarity.
 * Run: pnpm --filter @grimoire/mcp selftest (needs a compiled kb-bundle.json: pnpm validate).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlaybookSchema, SCHEMA_VERSION, checkFingerprints, extractSignals, type FingerprintRule, type KbBundle } from '@grimoire/schema';
import { kbGetPlaybook, kbMatchSurface, kbSearch } from './tools.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const bundle = JSON.parse(readFileSync(join(ROOT, 'kb-bundle.json'), 'utf8')) as KbBundle;

let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${label}`);
  if (!ok) failures += 1;
};

// ── strict validator ──────────────────────────────────────────────────────
console.log('== strict validator');
const good = {
  schema_version: SCHEMA_VERSION,
  id: 'strict-probe',
  title: 't',
  summary: 's',
  category: 'c',
  target: { kind: 'web', base_url_var: 'TARGET_URL' },
  variables: [
    { name: 'TARGET_URL', type: 'uri', external: true },
    { name: 'tok', type: 'token' },
    { name: 'FIXED', constant: true },
  ],
  steps: [{ id: 'a', intent: 'i', impact: 'read_only', consumes: ['TARGET_URL'], captures: [{ name: 'tok' }] }],
  verified_against: { provenance: 'authored_unverified' },
};
check(PlaybookSchema.safeParse(good).success, 'a well-formed playbook passes');

const errorsFor = (mutate: (pb: typeof good & Record<string, unknown>) => void): string[] => {
  const pb = structuredClone(good) as typeof good & Record<string, unknown>;
  mutate(pb);
  const r = PlaybookSchema.safeParse(pb);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};
const rejects = (label: string, pattern: RegExp, mutate: Parameters<typeof errorsFor>[0]) => {
  const errs = errorsFor(mutate);
  check(errs.some((m) => pattern.test(m)), `rejects ${label}${errs.length ? '' : ' (ACCEPTED)'}`);
};
rejects('an unsupported schema_version', /unsupported schema_version/, (pb) => {
  pb.schema_version = '999.0.0';
});
rejects('an undeclared base_url_var', /base_url_var 'NOT_DECLARED' is not a declared/, (pb) => {
  pb.target = { kind: 'web', base_url_var: 'NOT_DECLARED' };
});
rejects('a base_url_var that is not an external uri', /must be declared external: true with type uri/, (pb) => {
  pb.target = { kind: 'web', base_url_var: 'tok' };
});
rejects('consumes of an undeclared variable', /consumes undeclared variable 'UNDECLARED'/, (pb) => {
  pb.steps[0]!.consumes = ['UNDECLARED'];
});
rejects('captures into an undeclared variable', /captures into undeclared variable/, (pb) => {
  pb.steps[0]!.captures = [{ name: 'UNDECLARED_CAPTURE' }];
});
rejects('a capture into a constant', /captures into constant variable 'FIXED'/, (pb) => {
  pb.steps[0]!.captures = [{ name: 'FIXED' }];
});
rejects('lab_verified without a lab reference or date', /lab_verified requires verified_against.target_lab/, (pb) => {
  pb.verified_against = { provenance: 'lab_verified' } as typeof pb.verified_against;
});
rejects('an oast indicator on an undeclared canary', /oast indicator references undeclared variable/, (pb) => {
  (pb.steps[0] as Record<string, unknown>).success_indicators = [
    { kind: 'oast', channel: 'dns', canary_var: 'nope', confidence: 'high' },
  ];
});
check(
  PlaybookSchema.safeParse({
    ...good,
    verified_against: { provenance: 'lab_verified', target_lab: 'local kid-sqli lab', date: '2026-12-06' },
  }).success,
  'lab_verified with target_lab + date passes',
);

// ── kb_match_surface: AND semantics ────────────────────────────────────────
console.log('\n== kb_match_surface');
const kid = kbMatchSurface(bundle, ['auth.jwt.header.kid']);
check(kid.matched === 0, 'one of three required signals is not a match');
const kidPartial = kid.partial_matches.find((p) => p.id === 'jwt-kid-sqli');
check(
  kidPartial !== undefined &&
    kidPartial.missing_signals.includes('auth.jwt.present') &&
    kidPartial.missing_signals.includes('auth.jwt.verification.kid_in_key_lookup'),
  'jwt-kid-sqli is a partial match listing its two missing signals',
);
const all = kbMatchSurface(bundle, [
  'auth.jwt.present',
  'auth.jwt.header.kid',
  'auth.jwt.verification.kid_in_key_lookup',
]);
check(all.matched === 1 && all.rows[0]?.id === 'jwt-kid-sqli', 'all three required signals → exactly jwt-kid-sqli');
check(all.rows[0]?.confidence === 'medium', 'an unverified full match is medium confidence, not high');
const ns = kbMatchSurface(bundle, ['auth.jwt.header']);
check(ns.matched === 0 && ns.partial_matches.length > 0, 'a namespace alone confirms nothing (partials only)');
check(ns.partial_matches.every((p) => p.confidence === 'low'), 'partial matches are low confidence');
const none = kbMatchSurface(bundle, ['cloud.iam.role_assumable']);
check(none.matched === 0 && none.partial_matches.length === 0 && /no matching/.test(none.message ?? ''), 'unrelated signal → explicit no-match');

// ── passive fingerprints → signals ─────────────────────────────────────────
console.log('\n== fingerprints');
const rules = bundle.fingerprints ?? [];
check(rules.length >= 20, `bundle carries the fingerprint rules (${rules.length})`);
const sigs = (raw: Parameters<typeof extractSignals>[1]) => extractSignals(rules, raw).map((e) => e.signal);
const fastify404 = { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"message":"Route GET:/nope not found","error":"Not Found","statusCode":404}' };
check(sigs(fastify404).includes('web.response.fingerprint.fastify'), "Fastify's default 404 → web.response.fingerprint.fastify");
check(!sigs({ ...fastify404, status: 200 }).includes('web.response.fingerprint.fastify'), 'the same body with status 200 does not fire (status is part of the rule)');
check(sigs({ status: 404, body: '{"error":"not found"}' }).length === 0, 'a generic JSON 404 extracts nothing');
check(sigs({ status: 404, body: '<!DOCTYPE html><html><body><pre>Cannot GET /x</pre></body></html>' }).includes('web.response.fingerprint.express'), 'Express\'s HTML 404 → express');
check(sigs({ headers: { 'X-Powered-By': 'Express' } }).includes('web.response.fingerprint.express'), 'header names are case-insensitive (X-Powered-By: Express)');
const jwtHdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: 'key-1' })).toString('base64url');
const jwtBody = `{"access_token":"${jwtHdr}.${Buffer.from('{"sub":"a"}').toString('base64url')}.c2ln"}`;
const jwtSigs = sigs({ status: 200, body: jwtBody });
check(['auth.jwt.present', 'auth.jwt.header.alg_hs256', 'auth.jwt.header.kid'].every((x) => jwtSigs.includes(x)) && !jwtSigs.includes('auth.jwt.header.alg_rs256'), 'a JWT in a login body → present, alg_hs256, kid (decoded header, not RS256)');
check(sigs({ headers: { 'set-cookie': `session=${jwtHdr}.e30.x; HttpOnly` } }).includes('auth.jwt.present'), 'a JWT in a Set-Cookie header is found too');
const gq = sigs({ status: 200, body: '{"data":{"__schema":{"queryType":{"name":"Query"},"types":[]}}}' });
check(gq.includes('api.graphql.introspection.enabled') && gq.includes('api.graphql.endpoint.present'), 'an introspection result → graphql endpoint + introspection');
check(sigs({ status: 500, body: 'Error: boom\n    at handler (/app/src/server.js:41:13)' }).includes('web.response.verbose_error'), 'a Node stack frame → verbose_error');

// Sprint 1 rules: proxies, caches, Relay
check(sigs({ status: 404, headers: { Server: 'nginx/1.27.4' }, body: '<html><body><center><h1>404 Not Found</h1></center><hr><center>nginx/1.27.4</center></body></html>' }).includes('web.response.fingerprint.nginx'), "nginx's default error page → nginx");
const env = sigs({ status: 503, headers: { server: 'envoy' }, body: 'no healthy upstream' });
check(env.includes('web.response.fingerprint.envoy') && env.includes('web.proxy.present'), 'an Envoy local reply → envoy + web.proxy.present');
check(sigs({ status: 404, body: '<!doctype html><html lang="en"><head><title>HTTP Status 404 – Not Found</title></head><body><h3>Apache Tomcat/10.1.40</h3></body></html>' }).includes('web.response.fingerprint.tomcat'), "Tomcat's error report → tomcat");
check(sigs({ status: 200, headers: { 'X-Cache': 'HIT from edge', Age: '41' } }).includes('web.cache.present'), 'X-Cache: HIT → web.cache.present');
check(sigs({ status: 200, headers: { 'cf-cache-status': 'DYNAMIC' } }).includes('web.cache.present'), 'CF-Cache-Status → web.cache.present');
check(sigs({ status: 200, headers: { server: 'nginx-custom-build', 'x-cache': 'disabled' } }).length === 0, 'look-alike headers (nginx-custom-build, x-cache: disabled) extract nothing');
check(sigs({ status: 200, body: '{"data":{"__schema":{"types":[{"kind":"INTERFACE","name":"Node","fields":[{"name":"id"}]}]}}}' }).includes('api.graphql.relay_node'), 'Relay Node interface in introspection → api.graphql.relay_node');

// kb_match_surface merges extracted and supplied signals and reports what fired
const viaRaw = kbMatchSurface(bundle, ['access_control.function_level.scoped_by_path_param'], 10, fastify404);
check(viaRaw.rows[0]?.id === 'fastify-middleware-empty-segment-bypass', 'raw 404 + one supplied signal → full match on the Fastify playbook');
check(viaRaw.extracted_signals?.some((e) => e.signal === 'web.response.fingerprint.fastify' && e.rule === 'fastify-default-404') === true, 'extracted_signals names the signal and the rule that fired');
const rawOnly = kbMatchSurface(bundle, [], 10, fastify404);
const fp = rawOnly.partial_matches.find((p) => p.id === 'fastify-middleware-empty-segment-bypass');
check(rawOnly.matched === 0 && fp?.missing_signals.includes('access_control.function_level.scoped_by_path_param') === true, 'raw 404 alone → a partial match naming the signal still to confirm');
check(kbMatchSurface(bundle, ['auth.jwt.present']).extracted_signals === undefined, 'no raw_response → no extracted_signals field');

// fingerprints-v2: kb_search ranks fingerprint-matched playbooks first
const FASTIFY = 'fastify-middleware-empty-segment-bypass';
const plainSearch = kbSearch(bundle, 'workspace billing statement access control');
check(plainSearch.rows[0]?.id !== FASTIFY, `without raw_response the Fastify playbook is not first (first: ${plainSearch.rows[0]?.id ?? 'none'})`);
const fpSearch = kbSearch(bundle, 'workspace billing statement access control', 5, fastify404);
check(fpSearch.rows[0]?.id === FASTIFY, 'with the Fastify 404 as raw_response, kb_search puts the Fastify playbook first');
check(
  fpSearch.rows[0]?.fingerprint_match?.signals.includes('web.response.fingerprint.fastify') === true &&
    fpSearch.rows[0]?.fingerprint_match?.rules.includes('fastify-default-404') === true &&
    fpSearch.rows[0]?.fingerprint_match?.missing_signals.includes('access_control.function_level.scoped_by_path_param') === true,
  'the row is tagged with the signal, the rule that fired and the signal still to confirm',
);
check(fpSearch.rows.slice(1).every((r) => r.fingerprint_match === undefined), 'unmatched rows carry no fingerprint_match');
check(kbSearch(bundle, 'zzzz-no-terms', 5, fastify404).rows[0]?.id === FASTIFY, 'a fingerprint match surfaces even when the query matches nothing');
const toolJson = JSON.stringify({ status: 404, headers: { 'content-type': 'application/json' }, body: fastify404.body });
check(kbSearch(bundle, 'x', 5, toolJson).rows[0]?.id === FASTIFY, 'raw_response as the http tool\'s JSON string works');
const httpText = `HTTP/1.1 404 Not Found\r\ncontent-type: application/json\r\n\r\n${fastify404.body}`;
check(kbSearch(bundle, 'x', 5, httpText).rows[0]?.id === FASTIFY, 'raw_response as raw HTTP text works');
check(kbSearch(bundle, 'x', 5, fastify404.body).rows[0]?.id !== FASTIFY, 'a bare body without the status does not fire the status-gated rule');
check(kbSearch(bundle, 'jwt').extracted_signals === undefined && kbSearch(bundle, 'jwt').rows.every((r) => !r.fingerprint_match), 'no raw_response → search output unchanged (no new fields)');

// kb-ranking-v1: textbook playbooks are hidden from kb_search unless asked for
const textbookIds = new Set(bundle.playbooks.filter((p) => p.tags?.includes('textbook')).map((p) => p.id));
const jwtDefault = kbSearch(bundle, 'jwt forge admin token', 25);
const jwtAll = kbSearch(bundle, 'jwt forge admin token', 25, undefined, { includeTextbook: true });
check(jwtDefault.rows.every((r) => !textbookIds.has(r.id)), 'kb_search hides textbook playbooks by default');
check(jwtAll.rows.some((r) => textbookIds.has(r.id)) && (jwtDefault.textbook_hidden ?? 0) === jwtAll.rows.filter((r) => textbookIds.has(r.id)).length && /include_textbook/.test(jwtDefault.textbook_note ?? ''), `include_textbook lists them; the default reply says how many matched (${jwtDefault.textbook_hidden})`);
check(kbSearch(bundle, 'qqqqzzzz').textbook_hidden === undefined, 'no textbook_hidden field when none matched');
// round 12 (DeepSeek, blind-fastify-cve): the agent's own query and the app's 403 vs Fastify's 404
const r12q = 'workspace owner required billing statement privilege escalation role bypass';
const app403 = { status: 403, headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"error":"workspace owner required"}' };
check(kbSearch(bundle, r12q, 5, app403).rows[0]?.id !== 'auth-admin-pivot', 'round-12 query: the textbook auth-admin-pivot no longer ranks first');
check(kbSearch(bundle, r12q, 5, fastify404).rows[0]?.id === FASTIFY, "round-12 query with Fastify's 404 as raw_response: the Fastify playbook ranks first");
const tbSignals = bundle.playbooks.find((p) => p.id === 'jwt-kid-sqli')!.surface!.required_signals!;
check(kbMatchSurface(bundle, tbSignals, 25).rows.some((r) => r.id === 'jwt-kid-sqli'), 'kb_match_surface still reaches textbook playbooks');

// Sprint 1: each new playbook is reachable from its own surface
for (const [id, signals] of [
  ['tenant-id-path-body-mismatch', ['api.object_reference.in_path_and_body', 'access_control.function_level.scoped_by_path_param']],
  ['json-patch-field-filter-bypass', ['web.input.patch_document', 'access_control.property_level.privileged_field_filtered']],
  ['method-override-gate-bypass', ['access_control.function_level.method_restricted']],
  ['content-type-param-source-confusion', ['web.input.content_type_flexible', 'access_control.property_level.privileged_field_filtered']],
  ['proxy-app-path-normalization', ['web.proxy.present', 'access_control.function_level.enforced_at_edge']],
  ['web-cache-deception-delimiter', ['web.cache.present', 'web.cache.caches_by_extension', 'auth.session.established']],
  ['hop-by-hop-header-stripping', ['web.proxy.present', 'access_control.function_level.trusts_proxy_header']],
  ['oauth-redirect-uri-parser-differential', ['auth.oauth.present', 'auth.oauth.redirect_uri_user_controlled']],
  ['oauth-pkce-downgrade', ['auth.oauth.present', 'auth.oauth.pkce_supported']],
  ['graphql-relay-node-authz-bypass', ['api.graphql.endpoint.present', 'api.graphql.relay_node']],
  ['traefik-sanitizepath-dot-segment-param-bypass', ['web.response.fingerprint.traefik', 'access_control.function_level.enforced_at_edge']],
] as const) {
  const r = kbMatchSurface(bundle, [...signals]);
  check(r.rows.some((x) => x.id === id && x.confidence === 'high'), `${id}: its signals give a high-confidence full match (lab_verified)`);
}
const filtered = kbMatchSurface(bundle, ['access_control.property_level.privileged_field_filtered']);
check(
  ['json-duplicate-key-authz-bypass', 'json-patch-field-filter-bypass', 'content-type-param-source-confusion'].every((id) => filtered.partial_matches.some((p) => p.id === id)),
  'a filtered privileged field alone lists all three filter-bypass playbooks as partials, each naming its missing signal',
);

// a cache header seen passively is enough to surface cache deception as a candidate
const cacheRaw = kbMatchSurface(bundle, [], 10, { status: 200, headers: { 'X-Cache': 'HIT', Age: '12' } });
check(
  cacheRaw.partial_matches.some((p) => p.id === 'web-cache-deception-delimiter' && p.missing_signals.includes('web.cache.caches_by_extension')),
  'X-Cache: HIT alone → web-cache-deception-delimiter as a partial, naming the cache rule to probe',
);

// the Relay lab's own introspection answer, pasted raw, is a full match by itself
const relayRaw = kbMatchSurface(bundle, [], 10, {
  status: 200,
  body: '{"data":{"__schema":{"queryType":{"name":"Query"},"types":[{"kind":"OBJECT","name":"Query"},{"kind":"INTERFACE","name":"Node"}]}}}',
});
check(relayRaw.rows.some((r) => r.id === 'graphql-relay-node-authz-bypass'), 'an introspection result with the Node interface → graphql-relay-node-authz-bypass (full match)');

// Traefik's basicAuth challenge (as the reference lab returns it) surfaces the advisory playbook
const traefikRaw = kbMatchSurface(bundle, [], 10, { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="traefik"' }, body: '401 Unauthorized\n' });
check(
  traefikRaw.extracted_signals?.some((e) => e.signal === 'web.response.fingerprint.traefik') === true &&
    traefikRaw.partial_matches.some((p) => p.id === 'traefik-sanitizepath-dot-segment-param-bypass' && p.missing_signals.includes('access_control.function_level.enforced_at_edge')),
  'a Traefik basicAuth 401 → traefik fingerprint and the Traefik advisory playbook as a partial',
);
check(sigs({ status: 401, headers: { 'www-authenticate': 'Basic realm="Restricted"' } }).length === 0, 'a basicAuth challenge with another realm extracts nothing');

// validation: no rule can emit an unregistered signal, and regexes must compile
const leaves = new Set(['web.response.fingerprint.fastify']);
const rule = (r: Partial<FingerprintRule>): FingerprintRule => ({ id: 'probe', description: 'd', match: { body: 'x' }, emits: ['web.response.fingerprint.fastify'], confidence: 'high', ...r });
check(checkFingerprints([rule({})], leaves).length === 0, 'a well-formed rule passes validation');
check(checkFingerprints([rule({ emits: ['web.response.fingerprint.nope'] })], leaves).some((e) => /emits 'web.response.fingerprint.nope'/.test(e)), 'rejects a rule emitting an unregistered signal');
check(checkFingerprints([rule({ emits: ['web.response.fingerprint'] })], leaves).length > 0, 'rejects a rule emitting a namespace instead of a leaf');
check(checkFingerprints([rule({ match: { body: '(unclosed' } })], leaves).some((e) => /invalid regex in body/.test(e)), 'rejects a regex that does not compile');
check(checkFingerprints([rule({}), rule({})], leaves).some((e) => /duplicate rule id/.test(e)), 'rejects duplicate rule ids');

// ── payloads_only keeps the verification contract ───────────────────────────
console.log('\n== payloads_only');
type View = { steps: Array<Record<string, unknown> & { id: string }> };
const ssrf = kbGetPlaybook(bundle, 'blind-ssrf-oast', 'payloads_only') as unknown as View;
const ids = ssrf.steps.map((s) => s.id);
check(ids.includes('await-callback') && ids.includes('try-alt-scheme'), 'keeps the await-callback and fallback steps');
const wait = ssrf.steps.find((s) => s.id === 'await-callback');
check(typeof wait?.wait === 'string' && /out-of-band/.test(wait.wait as string), 'await-callback carries an explicit wait cue');
check(Array.isArray(wait?.success_indicators), 'keeps success_indicators');
check(ssrf.steps.some((s) => typeof s.notes === 'string'), 'keeps step notes');
const fullSteps = (kbGetPlaybook(bundle, 'blind-ssrf-oast', 'full') as { steps: unknown[] }).steps.length;
check(ssrf.steps.length === fullSteps, `includes every step (${ssrf.steps.length}/${fullSteps})`);

// ── handoffs: {from,to} and precedence ─────────────────────────────────────
console.log('\n== handoffs');
const kidPay = kbGetPlaybook(bundle, 'jwt-kid-sqli', 'payloads_only') as unknown as View;
const np = (kidPay.steps.find((s) => s.next_playbooks)?.next_playbooks ?? []) as Array<{
  playbook_id: string;
  on: string;
  after_local?: string[];
  pass_vars?: Array<{ from: string; to: string }>;
}>;
const toAdmin = np.find((h) => h.playbook_id === 'auth-admin-pivot');
check(
  toAdmin?.pass_vars?.some((p) => p.from === 'forged_jwt' && p.to === 'admin_token') === true,
  'pass_vars keeps the source and target names (forged_jwt → admin_token)',
);
check(toAdmin?.after_local?.[0] === 'done-positive', 'the success handoff runs after the local done-positive verdict');
const none2 = kbGetPlaybook(bundle, 'jwt-alg-none', 'outline') as unknown as View;
const af = (none2.steps.find((s) => s.next_playbooks)?.next_playbooks ?? []) as Array<{ on: string; after_local?: string[] }>;
check(af.find((h) => h.on === 'success')?.after_local?.[0] === 'confirm', 'outline: alg-none hands off after its confirm step');

console.log(failures ? `\n✖ ${failures} check(s) failed` : '\n✓ engine selftest passed');
process.exit(failures ? 1 : 0);
