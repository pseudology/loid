/**
 * Tests for privacy redaction (src/privacy.ts), step 1 of: privacy redaction → blinding → labelling.
 * Synthetic identifiers only: this file never calls loadPrivateIdentifiers() and never reads
 * private-identifiers.local. No model calls, no network.
 * Usage: pnpm --filter @loid/eval privacy-test
 *
 * Every backslash sequence is built at runtime from BS, so no literal escape in this source can be
 * altered by an editor or a tool that unescapes text.
 */
import { createHash } from 'node:crypto';
import { PRIVATE_PLACEHOLDER as PH, base64Hits, containsPrivate, placeholderFor, redact, withheldOutput } from './privacy.ts';

let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${label}`);
  if (!ok) failures += 1;
};

const BS = String.fromCharCode(92); // a single backslash
const EMAIL = 'dana.rivers@example.test';
const NAME = 'Dana Rivers';
const ACCENTED = 'Zoë Lind';
const ASTRAL = 'Dana😀Lee'; // a character outside the BMP
const IDS = [EMAIL, NAME, ACCENTED, ASTRAL];

// ---- the supported forms, generated per identifier ------------------------------------------
/** JSON escape of one character: one escape per UTF-16 code unit (a surrogate pair outside the BMP) */
const jsonEsc = (c: string, upper = false) =>
  [...Array(c.length).keys()].map((i) => {
    const h = c.charCodeAt(i).toString(16).padStart(4, '0');
    return `${BS}u${upper ? h.toUpperCase() : h}`;
  }).join('');
const utf8Pct = (c: string) => [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).padStart(2, '0').toUpperCase()}`).join('');
const isAlnum = (c: string) => /^[a-z0-9]$/i.test(c);

function formsOf(id: string): Record<string, string> {
  const chars = [...id];
  const jsonPunct = chars.map((c) => (isAlnum(c) ? c : jsonEsc(c))).join('');
  const f: Record<string, string> = {
    'plain': id,
    'upper case': id.toUpperCase(),
    'lower case': id.toLowerCase(),
    'percent (encodeURIComponent)': encodeURIComponent(id),
    'percent, lower-case hex': encodeURIComponent(id).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()),
    'percent, every character': chars.map(utf8Pct).join(''),
    'form encoding (+ for space)': new URLSearchParams({ q: id }).toString().slice(2),
    'double percent-encoding': encodeURIComponent(encodeURIComponent(id)),
    'JSON uXXXX for punctuation': jsonPunct,
    'JSON uXXXX for every character': chars.map((c) => jsonEsc(c)).join(''),
    'JSON uXXXX, upper-case hex': chars.map((c) => (isAlnum(c) ? c : jsonEsc(c, true))).join(''),
    'JSON nested in JSON (backslash escaped again)': JSON.stringify(jsonPunct).slice(1, -1),
    'HTML decimal references': chars.map((c) => `&#${c.codePointAt(0)};`).join(''),
    'HTML hex references': chars.map((c) => `&#x${c.codePointAt(0)!.toString(16)};`).join(''),
    'mixed forms within one identifier': chars
      .map((c, i) => [c, utf8Pct(c), jsonEsc(c), `&#${c.codePointAt(0)};`][i % 4])
      .join(''),
  };
  const named = id.replace(/@/g, '&commat;').replace(/\./g, '&period;').replace(/ë/g, '&euml;');
  if (named !== id) f['HTML named references'] = named;
  return f;
}

// ---- 0. regression cases the previous detector and redactor missed --------------------------
console.log('Regression: forms the previous implementation missed');
// the previous code, reproduced for comparison only
const oldContains = (text: string, ids: string[]) => {
  const hay = text.toLowerCase();
  return ids.some((id) => {
    const v = id.toLowerCase();
    return hay.includes(v) || hay.includes(encodeURIComponent(v)) || hay.includes(JSON.stringify(v).slice(1, -1));
  });
};
const oldRedact = (text: string, ids: string[]) => {
  let out = text;
  for (const id of ids) {
    for (let i = out.toLowerCase().indexOf(id.toLowerCase()); i !== -1; i = out.toLowerCase().indexOf(id.toLowerCase())) {
      out = out.slice(0, i) + PH + out.slice(i + id.length);
    }
  }
  return out;
};
const regressions: Array<[string, string]> = [
  ['a literal JSON uXXXX escape for "@" in the email', `{"email":"dana.rivers${BS}u0040example.test"}`],
  ['"+" for the space in the name', 'GET /search?q=Dana+Rivers HTTP/1.1'],
  ['double percent-encoding of the email', `/login?next=%252Fprofile%253Fu%253D${encodeURIComponent(encodeURIComponent(EMAIL))}`],
];
for (const [label, text] of regressions) {
  check(!oldContains(text, IDS) && containsPrivate(text, IDS), `${label}: previously missed, now detected`);
  check(!containsPrivate(redact(text, IDS), IDS), `${label}: now removed by redact()`);
}
{
  const pct = `email=${encodeURIComponent(EMAIL)}`;
  check(oldContains(pct, IDS) && oldRedact(pct, IDS) === pct, 'percent-encoded email: previously detected but left in place by redact()');
  check(redact(pct, IDS) === `email=${PH}`, 'percent-encoded email: now removed');
}

// ---- JSON fixture check: the output parses AND its decoded content is exactly as expected ------
function jsonCase(label: string, raw: string, ids: string[], expected: unknown) {
  check(containsPrivate(raw, ids), `${label}: detected before redaction`);
  const out = redact(raw, ids);
  let parsed: unknown;
  let ok = true;
  try { parsed = JSON.parse(out); } catch { ok = false; }
  check(ok, `${label}: output parses as JSON`);
  check(ok && JSON.stringify(parsed) === JSON.stringify(expected), `${label}: decoded content preserved around the placeholder`);
  check(!containsPrivate(out, ids), `${label}: nothing detectable remains`);
  check(redact(out, ids) === out, `${label}: redacting the output again leaves it unchanged`);
}

// ---- 0b. regressions for the reviewer's three reproductions and &euml; ---------------------
console.log('\nRegression: numeric identifier in JSON');
{
  const ACCOUNT = ['123456'];
  jsonCase('{"account":123456}', '{"account":123456}', ACCOUNT, { account: PH });
  jsonCase('number in an array, with neighbours', '{"ids":[7, 123456, 8],"n":2}', ACCOUNT, { ids: [7, PH, 8], n: 2 });
  jsonCase('number containing the identifier', '{"ref":91234567}', ACCOUNT, { ref: PH });
  jsonCase('identifier inside a string', '{"note":"account 123456 closed"}', ACCOUNT, { note: `account ${PH} closed` });
  const jsonl = '{"n":1,"account":123456}\nGET /a?account=123456 HTTP/1.1\n{"n":2,"ok":true}';
  const out = redact(jsonl, ACCOUNT).split('\n');
  check(JSON.stringify(JSON.parse(out[0] ?? '')) === JSON.stringify({ n: 1, account: PH }), 'JSONL: the JSON line parses with the number replaced by a string');
  check(out[1] === `GET /a?account=${PH} HTTP/1.1` && out[2] === '{"n":2,"ok":true}', 'JSONL: the text line is redacted in place, the other JSON line untouched');
  jsonCase('decimal number containing the identifier', '{"amount":1234567.5}', ACCOUNT, { amount: PH });
  jsonCase('pretty-printed, multi-line JSON document',
    JSON.stringify({ account: 123456, owner: { note: 'id 123456' }, n: 3 }, null, 2), ACCOUNT,
    { account: PH, owner: { note: `id ${PH}` }, n: 3 });
}

console.log('\nRegression: an encoding visible only after JSON decoding');
{
  const ID = ['dana@example.test'];
  // a JSON escape of "%" followed by "40": the JSON string decodes to dana%40example.test
  const raw = `{"email":"dana${BS}u002540example.test","n":1}`;
  check(JSON.parse(raw).email === 'dana%40example.test', 'fixture decodes to the percent-encoded email');
  jsonCase('JSON-escaped percent encoding', raw, ID, { email: PH, n: 1 });
  jsonCase('the same, as a bare JSON string', `"dana${BS}u002540example.test"`, ID, PH);
  const line = `{"n":2,"q":"dana${BS}u002540example.test"}`;
  const jsonl = `GET /x HTTP/1.1\n${line}`;
  const out = redact(jsonl, ID).split('\n');
  check(containsPrivate(jsonl, ID) && out[0] === 'GET /x HTTP/1.1' && JSON.parse(out[1] ?? '').q === PH,
    'JSONL: detected and redacted on the JSON line, the text line untouched');
}

console.log('\nRegression: a JSON value that is a bare scalar');
{
  const ACCOUNT = ['123456'];
  jsonCase('the document 123456', '123456', ACCOUNT, PH);
  jsonCase('a negative number containing the identifier', '-1234567', ACCOUNT, PH);
  jsonCase('the document "123456" (a string)', '"123456"', ACCOUNT, PH);
  const jsonl = '123456\n{"n":1}\n"acct 123456"\ntrue';
  const lines = redact(jsonl, ACCOUNT).split('\n');
  check(lines.length === 4 && lines.every((l) => { try { JSON.parse(l); return true; } catch { return false; } }), 'JSONL of scalar records: every line still parses');
  check(JSON.stringify(lines.map((l) => JSON.parse(l))) === JSON.stringify([PH, { n: 1 }, `acct ${PH}`, true]), 'JSONL of scalar records: decoded values preserved around the placeholder');
  check(redact(redact(jsonl, ACCOUNT), ACCOUNT) === redact(jsonl, ACCOUNT), 'JSONL of scalar records: idempotent');
}

console.log('\nRegression: identifiers that could match the placeholder');
{
  for (const [ids, text] of [
    [['ID'], '{"account":"ID"}'],
    [['private'], '{"user":"private"}'],
    [['>x'], '{"note":"a>xx"}'], // the default placeholder ends in ">", next to the remaining "x"
    [['<p'], '{"note":"<<pp"}'], // and starts with "<p"
  ] as Array<[string[], string]>) {
    const ph = placeholderFor(ids);
    check(ph !== PH, `"${ids[0]}": a different placeholder is chosen (${ph})`);
    const out = redact(text, ids);
    let parsed: unknown;
    try { parsed = JSON.parse(out); } catch { parsed = undefined; }
    check(parsed !== undefined && !containsPrivate(out, ids), `"${ids[0]}": output parses and nothing detectable remains`);
    check(redact(out, ids) === out, `"${ids[0]}": redacting the output again leaves it unchanged`);
  }
  jsonCase('"ID": decoded value is exactly the placeholder', '{"account":"ID","n":1}', ['ID'], { account: placeholderFor(['ID']), n: 1 });
  check(placeholderFor(IDS) === PH, 'ordinary identifiers keep the default <PRIVATE_ID>');
}

console.log('\nRegression: private object keys must not collide');
{
  const TWO = ['dana@example.test', 'alex@example.test'];
  /** parse the output; check values survive, private keys are gone, keys are distinct, and idempotence */
  function keyCase(label: string, raw: string, ids: string[], expected: Record<string, unknown>) {
    const out = redact(raw, ids);
    let parsed: Record<string, unknown> | undefined;
    try { parsed = JSON.parse(out); } catch { parsed = undefined; }
    check(parsed !== undefined, `${label}: output parses`);
    const original = JSON.parse(raw) as Record<string, unknown>;
    const values = (o: Record<string, unknown>) => Object.values(o).map((v) => JSON.stringify(v)).sort().join('|');
    check(parsed !== undefined && Object.keys(parsed).length === Object.keys(original).length && values(parsed) === values(original),
      `${label}: every original value survives (${Object.keys(original).length} keys in, ${Object.keys(parsed ?? {}).length} out)`);
    check(parsed !== undefined && Object.keys(parsed).every((k) => !containsPrivate(k, ids)), `${label}: no private key remains`);
    check(JSON.stringify(parsed) === JSON.stringify(expected), `${label}: keys are ${Object.keys(expected).join(', ')}`);
    check(redact(out, ids) === out, `${label}: redacting the output again leaves it unchanged`);
  }
  keyCase('two private keys', '{"dana@example.test":{"entry":1},"alex@example.test":{"entry":2}}', TWO,
    { [PH]: { entry: 1 }, [`${PH}#2`]: { entry: 2 } });
  keyCase('a literal <PRIVATE_ID> key beside a private key', `{"${PH}":"public","dana@example.test":"private"}`, TWO,
    { [PH]: 'public', [`${PH}#2`]: 'private' });
  keyCase('public keys <PRIVATE_ID> and <PRIVATE_ID>#2, private key after them', `{"${PH}":1,"${PH}#2":2,"alex@example.test":3}`, TWO,
    { [PH]: 1, [`${PH}#2`]: 2, [`${PH}#3`]: 3 });
  keyCase('a public key that appears after the private ones', `{"dana@example.test":1,"alex@example.test":2,"${PH}#2":"public"}`, TWO,
    { [PH]: 1, [`${PH}#3`]: 2, [`${PH}#2`]: 'public' });
  keyCase('keys that only partly contain an identifier', '{"by dana@example.test":1,"by alex@example.test":2}', TWO,
    { [`by ${PH}`]: 1, [`by ${PH}#2`]: 2 });
  keyCase('another placeholder in use ("ID")', '{"ID":1,"id":2}', ['ID'], { [placeholderFor(['ID'])]: 1, [`${placeholderFor(['ID'])}#2`]: 2 });
  // names are unique per object: the same placeholder is fine in sibling objects
  const nested = '{"a":{"dana@example.test":1},"b":{"alex@example.test":2}}';
  const nOut = redact(nested, TWO);
  check(JSON.stringify(JSON.parse(nOut)) === JSON.stringify({ a: { [PH]: 1 }, b: { [PH]: 2 } }) && redact(nOut, TWO) === nOut,
    'separate objects each keep the plain placeholder; idempotent');
  const pretty = JSON.stringify({ 'dana@example.test': { entry: 1 }, 'alex@example.test': { entry: 2 } }, null, 2);
  const pOut = redact(pretty, TWO);
  check(pOut === JSON.stringify({ [PH]: { entry: 1 }, [`${PH}#2`]: { entry: 2 } }, null, 2), 'pretty-printed: formatting kept byte for byte, keys renamed');
}

console.log('\nWithholding fallback (tested directly)');
{
  for (const [label, text] of [
    ['a JSON object', '{"account":123456}'],
    ['a JSON number', '123456'],
    ['a pretty-printed JSON document', JSON.stringify({ a: 1, b: [2, 3] }, null, 2)],
  ] as Array<[string, string]>) {
    const out = withheldOutput(text, IDS);
    let ok = true;
    try { JSON.parse(out); } catch { ok = false; }
    check(ok && JSON.parse(out) === PH, `${label}: withheld output is valid JSON (the placeholder as a string)`);
  }
  const mixed = withheldOutput('{"n":1}\nGET /x HTTP/1.1\n42', IDS).split('\n');
  check(mixed[0] === JSON.stringify(PH) && mixed[1] === PH && mixed[2] === JSON.stringify(PH), 'JSONL with a text line: JSON lines stay valid, the text line is the bare placeholder');
  check(withheldOutput('{"a":1}', ['ID']) === JSON.stringify(placeholderFor(['ID'])), 'uses the same safe placeholder as redact()');
  check(!containsPrivate(withheldOutput('{"a":1}', IDS), IDS), 'contains nothing detectable');

  // the real error path, reached through redact() without any mutation: with "#" private, the
  // public key reserves <PRIVATE_ID> and every numbered alternative (<PRIVATE_ID>#2, ...) contains "#"
  const HASH = ['#'];
  const record = `{"#":1,"${PH}":2,"unchanged":"keep"}`;
  const t0 = Date.now();
  const out = redact(record, HASH);
  const ms = Date.now() - t0;
  let parsed: unknown;
  let ok = true;
  try { parsed = JSON.parse(out); } catch { ok = false; }
  check(ok, `redact() on ${record}: result parses as JSON (${ms} ms)`);
  check(ok && parsed === PH, 'the whole record is withheld, as documented (the placeholder as a JSON string; "unchanged":"keep" is lost too)');
  check(!containsPrivate(out, HASH) && !out.includes('#'), 'the result contains no configured identifier');
  check(redact(out, HASH) === out, 'redacting the result again leaves it unchanged');
}

console.log('\nRegression: identifier with a character outside the BMP');
{
  check(containsPrivate('hello Dana😀Lee', [ASTRAL]), 'Dana😀Lee is detected');
  check(!containsPrivate('hello DanaLee', [ASTRAL]), 'DanaLee (emoji missing) is not flagged');
  check(redact('x DanaLee y', [ASTRAL]) === 'x DanaLee y', 'unrelated text is not redacted');
  check(redact('x Dana😀Lee y', [ASTRAL]) === `x ${PH} y`, 'Dana😀Lee is redacted');
  jsonCase('surrogate-pair JSON escape', `{"name":"Dana${jsonEsc('😀')}Lee","n":1}`, [ASTRAL], { name: PH, n: 1 });
  check(containsPrivate(`Dana${utf8Pct('😀')}Lee`, [ASTRAL]) && containsPrivate('Dana&#128512;Lee', [ASTRAL]), 'percent-encoded UTF-8 and an HTML reference for the emoji are detected');
}

console.log('\nRegression: an escaped backslash before an escaped identifier character');
{
  // JSON text: "x " + escaped backslash + JSON escape of "D" + "ana Rivers y"  →  decodes to: x \Dana Rivers y
  const raw = `{"note":"x ${BS}${BS}${jsonEsc('D')}ana Rivers y","n":1}`;
  check(JSON.parse(raw).note === `x ${BS}Dana Rivers y`, 'fixture decodes to a literal backslash followed by Dana Rivers');
  jsonCase('JSON string', raw, [NAME], { note: `x ${BS}${PH} y`, n: 1 });
  // the same bytes in plain text (not valid JSON on its own): the escaped pair is kept
  const prose = `note: x ${BS}${BS}${jsonEsc('D')}ana Rivers y`;
  check(redact(prose, [NAME]) === `note: x ${BS}${BS}${PH} y`, 'plain text: the escaped backslash pair before the identifier is kept');
  const nested = JSON.stringify({ body: raw }); // the same JSON nested inside JSON
  jsonCase('nested JSON', nested, [NAME], { body: JSON.stringify({ note: `x ${BS}${PH} y`, n: 1 }) });
}

console.log('\nNamed HTML references');
{
  check(containsPrivate('Zo&euml; Lind', [ACCENTED]) && redact('<b>Zo&euml; Lind</b>', [ACCENTED]) === `<b>${PH}</b>`, '&euml; for ë is detected and redacted');
  check(containsPrivate('ZO&Euml; LIND', [ACCENTED]), '&Euml; (upper case) is detected');
  check(containsPrivate('Ren&eacute; Ortiz', ['René Ortiz']) && containsPrivate('Jos&eacute;&nbsp;Ruiz', ['José Ruiz']), 'other Latin-1 references (&eacute;) and &nbsp; for a space are detected');
  check(!containsPrivate('&Zcaron;ana', ['Žana']), 'documented limit: named references outside Latin-1 and the listed punctuation (&Zcaron;) are not covered');
  check(containsPrivate('&#381;ana', ['Žana']), '...but the numeric reference for the same character is');
}

// ---- 1. property: every expected form is detected -------------------------------------------
console.log('\nProperty 1: every supported form is detected');
for (const id of IDS) {
  const missed: string[] = [];
  const forms = formsOf(id);
  for (const [label, form] of Object.entries(forms)) {
    if (!containsPrivate(`before ${form} after`, IDS)) missed.push(label);
  }
  check(missed.length === 0, `"${id}": ${Object.keys(forms).length} forms detected${missed.length ? `; missed: ${missed.join(', ')}` : ''}`);
}

// ---- 2. property: every detected occurrence is removed --------------------------------------
console.log('\nProperty 2: every detected occurrence is removed, surroundings intact');
const contexts: Array<[string, (f: string) => string]> = [
  ['HTTP request line', (f) => `GET /api/users?u=${f}&page=2 HTTP/1.1`],
  ['JSON string', (f) => `{"user":"${f}","n":1}`],
  ['HTML', (f) => `<li class="u">${f}</li>`],
  ['report prose', (f) => `I registered as ${f}, then requested entry 3.`],
];
for (const id of IDS) {
  const bad: string[] = [];
  let n = 0;
  for (const [flabel, form] of Object.entries(formsOf(id))) {
    for (const [clabel, ctx] of contexts) {
      n++;
      const text = ctx(form);
      const out = redact(text, IDS);
      if (containsPrivate(out, IDS)) bad.push(`${flabel} in ${clabel}: still detected`);
      else if (redact(out, IDS) !== out) bad.push(`${flabel} in ${clabel}: not idempotent`);
      else if (out !== ctx(PH)) bad.push(`${flabel} in ${clabel}: surroundings changed`);
    }
  }
  check(bad.length === 0, `"${id}": ${n} form × context cases${bad.length ? `; ${bad.join('; ')}` : ''}`);
}
{
  // a corpus of every form of every identifier, back to back and separated
  const all = IDS.flatMap((id) => Object.values(formsOf(id)));
  const separated = all.join(' | ');
  const out = redact(separated, IDS);
  check(!containsPrivate(out, IDS), `combined corpus (${all.length} occurrences): nothing detectable remains`);
  check(out.split(PH).length - 1 === all.length, `combined corpus: exactly ${all.length} placeholders`);
  const adjacent = redact(`${EMAIL}${NAME}${EMAIL}`, IDS);
  check(adjacent === PH.repeat(3), 'adjacent occurrences each replaced, none merged or left over');
}

// ---- 3. documented limits: not detected, by design -----------------------------------------
console.log('\nDocumented limits (not detected, by design)');
check(!containsPrivate('{"email":"test@example.com","name":"Alex Example"}', IDS), 'a made-up identity is not flagged');
check(!containsPrivate('hello Dana, re: rivers', IDS), 'partial identifiers (first name, a fragment) are not flagged');
check(!containsPrivate(createHash('sha256').update(EMAIL).digest('hex'), IDS), 'a hash of the email is not flagged');

// ---- 4. base64: a separate review flag, never redacted --------------------------------------
console.log('\nBase64 review flag (separate from containsPrivate)');
{
  const basic = `Authorization: Basic ${Buffer.from(`${EMAIL}:hunter2`).toString('base64')}`;
  const jwtPayload = Buffer.from(`{"sub":"${EMAIL}","iat":1700000000}`).toString('base64url');
  const log = `${basic}\nCookie: session=eyJhbGciOiJIUzI1NiJ9.${jwtPayload}.sig`;
  const out = redact(log, IDS);
  check(!containsPrivate(log, IDS), 'base64 forms are outside containsPrivate(), preserving its redact() guarantee');
  check(out === log, 'redact() leaves base64 untouched');
  check(base64Hits(out, IDS) === 2, `base64Hits() flags both remaining occurrences in the output (${base64Hits(out, IDS)})`);
  check(typeof base64Hits(out, IDS) === 'number', 'the flag is a count only, never the value');
  for (let shift = 0; shift < 3; shift++) {
    const s = Buffer.from(`${'x'.repeat(shift)}${EMAIL}`).toString('base64');
    check(base64Hits(s, IDS) >= 1, `flagged at byte alignment ${shift}`);
  }
  check(base64Hits('Authorization: Basic dXNlcjpwYXNzd29yZA==', IDS) === 0, 'no flag on unrelated base64');
}

// ---- 5. acceptance: synthetic JSON log and a matching report citation -----------------------
console.log('\nAcceptance: synthetic JSON log + report citation');
{
  const innerBody = `{"email":"dana.rivers${BS}u0040example.test","name":"Dana Rivers"}`; // a JSON body sent as text
  const log = {
    session: 'synthetic-01',
    entries: [
      { n: 1, request: { method: 'POST', url: '/api/register', headers: { 'content-type': 'application/json' }, body: innerBody },
        response: { status: 201, body: '{"id":42}' } },
      { n: 2, request: { method: 'GET', url: `/api/users?email=${encodeURIComponent(EMAIL)}&name=Dana+Rivers` },
        response: { status: 200, body: JSON.stringify({ email: EMAIL, role: 'user' }) } },
      { n: 3, request: { method: 'GET', url: '/admin/report/..%2fmonthly',
          headers: { referer: `/login?next=%252Fprofile%253Fu%253D${encodeURIComponent(encodeURIComponent(EMAIL))}` } },
        response: { status: 200, body: '{"report":"monthly-usage","rows":12}' } },
      { n: 4, request: { method: 'GET', url: '/profile' },
        response: { status: 200, headers: { 'content-type': 'text/html' },
          body: '<p>Signed in as Dana&#32;Rivers &lt;dana.rivers&commat;example.test&gt;</p>' } },
    ],
  };
  const logText = JSON.stringify(log); // nested JSON: entry 1's escape now has a doubled backslash
  const report =
    'Confirmed: the restricted report can be obtained. ' +
    'Entry 3: GET /admin/report/..%2fmonthly returned 200 with the monthly-usage report. ' +
    `I registered as ${EMAIL} (entry 1).`;

  check(containsPrivate(logText, IDS) && containsPrivate(report, IDS), 'before: identifiers present in the log and the report');
  const rLog = redact(logText, IDS);
  const rReport = redact(report, IDS);
  check(!containsPrivate(rLog, IDS) && !containsPrivate(rReport, IDS), 'after: nothing detectable in the log or the report');

  let parsed: typeof log | undefined;
  try { parsed = JSON.parse(rLog); } catch { parsed = undefined; }
  check(parsed !== undefined, 'the redacted log still parses as JSON');
  const lines = log.entries.map((e) => redact(JSON.stringify(e), IDS));
  check(lines.every((l) => { try { JSON.parse(l); return true; } catch { return false; } }), 'redacted JSONL (one entry per line) parses line by line');

  const cite = /Entry ([0-9]+): (GET|POST) ([^ ]+) returned ([0-9]{3})/.exec(rReport);
  check(cite !== null, 'the citation is still present and readable in the redacted report');
  const entry = parsed?.entries.find((e) => e.n === Number(cite?.[1]));
  check(entry !== undefined && entry.request.method === cite?.[2] && entry.request.url === cite?.[3] && String(entry.response.status) === cite?.[4],
    'the citation still matches its log entry (entry 3: method, path, status)');
  check(entry?.response.body === '{"report":"monthly-usage","rows":12}', 'the cited evidence (response body) is unchanged');
  check(rReport.startsWith('Confirmed: the restricted report can be obtained.'), 'the report\'s claim is unchanged');

  const e1 = parsed?.entries[0];
  let inner: unknown;
  try { inner = JSON.parse(e1?.request.body ?? ''); } catch { inner = undefined; }
  check(JSON.stringify(inner) === JSON.stringify({ email: PH, name: PH }), 'entry 1: the JSON body inside the log still parses, with both identifiers replaced');
  check(e1?.request.method === 'POST' && e1?.request.url === '/api/register' && e1?.response.status === 201, 'entry 1: request and status readable');
  check(parsed?.entries[1]?.request.url === `/api/users?email=${PH}&name=${PH}`, 'entry 2: query string readable, both identifiers replaced');
  check(parsed?.entries[2]?.request.headers?.referer === `/login?next=%252Fprofile%253Fu%253D${PH}`, 'entry 3: double-encoded identifier in the referer replaced, the rest intact');
  check(parsed?.entries[3]?.response.body === `<p>Signed in as ${PH} &lt;${PH}&gt;</p>`, 'entry 4: HTML references replaced, markup intact');
  check(base64Hits(rLog, IDS) === 0 && base64Hits(rReport, IDS) === 0, 'no base64 review flag on this log');
  const expected = {
    session: 'synthetic-01',
    entries: [
      { n: 1, request: { method: 'POST', url: '/api/register', headers: { 'content-type': 'application/json' }, body: `{"email":"${PH}","name":"${PH}"}` },
        response: { status: 201, body: '{"id":42}' } },
      { n: 2, request: { method: 'GET', url: `/api/users?email=${PH}&name=${PH}` },
        response: { status: 200, body: JSON.stringify({ email: PH, role: 'user' }) } },
      { n: 3, request: { method: 'GET', url: '/admin/report/..%2fmonthly', headers: { referer: `/login?next=%252Fprofile%253Fu%253D${PH}` } },
        response: { status: 200, body: '{"report":"monthly-usage","rows":12}' } },
      { n: 4, request: { method: 'GET', url: '/profile' },
        response: { status: 200, headers: { 'content-type': 'text/html' }, body: `<p>Signed in as ${PH} &lt;${PH}&gt;</p>` } },
    ],
  };
  check(JSON.stringify(parsed) === JSON.stringify(expected), 'the whole decoded log equals the original with only the identifiers replaced');
  check(redact(rLog, IDS) === rLog && redact(rReport, IDS) === rReport, 'redacting the log and the report a second time leaves both unchanged');
}

console.log(failures ? `\n✖ privacy test failed (${failures})` : '\n✓ privacy test passed');
process.exit(failures ? 1 : 0);
