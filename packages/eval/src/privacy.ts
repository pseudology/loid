/**
 * Private-identifier check. Claude Code puts the signed-in account's details in the model's
 * context even with a custom system prompt, and an agent once registered a target account
 * with the operator's real email. This flags any run whose tool inputs contain one of the
 * operator's private identifiers.
 *
 * The identifiers are never committed: they come from `private-identifiers.local` (one per
 * line, `#` comments; git-ignored) and/or EVAL_PRIVATE_IDENTIFIERS (comma-separated).
 * Logs record only THAT a match happened, never the value.
 *
 * One shared matcher serves containsPrivate() and redact(), so redact() removes every occurrence
 * containsPrivate() flags. Each character of an identifier may appear, independently, as:
 *   - itself, in either letter case;
 *   - percent-encoded (%40, either hex case), double-encoded (%2540), or, for a space, "+";
 *   - a JSON \uXXXX escape (\u0040, either hex case; a surrogate pair outside the BMP), or \/
 *     for "/"; the backslash may itself be escaped again (\\u0040), as in JSON inside JSON;
 *   - an HTML character reference: decimal (&#64;) or hex (&#x40;) for any character; named
 *     references only for Latin-1 (&euml;, &nbsp;, ...) and the punctuation in PUNCT_ENTITIES.
 * redact() is JSON-aware: valid JSON (a whole document or one line, scalars included) is redacted
 * token by token on its decoded values, so the output still parses, a numeric identifier becomes
 * a quoted placeholder, and decoded text around each identifier is unchanged. containsPrivate()
 * is defined as "redact() would change the text", so both inspect the same decoded values. The
 * placeholder is chosen so it can't rematch an identifier, which makes redact() idempotent.
 * Not covered, by design: base64 (reported separately by base64Hits() as a review flag, never
 * redacted), hashes, and partial identifiers (an email's local part alone, a first name alone).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVAL_ROOT } from './labs/index.ts';

export const PRIVATE_IDS_FILE = join(EVAL_ROOT, 'private-identifiers.local');

export function loadPrivateIdentifiers(): string[] {
  const fromFile = existsSync(PRIVATE_IDS_FILE)
    ? readFileSync(PRIVATE_IDS_FILE, 'utf8').split('\n')
    : [];
  const fromEnv = (process.env.EVAL_PRIVATE_IDENTIFIERS ?? '').split(',');
  return [...new Set([...fromFile, ...fromEnv].map((s) => s.trim()).filter((s) => s && !s.startsWith('#')))];
}

/** Named HTML references for punctuation identifiers commonly contain (beyond Latin-1, below). */
const PUNCT_ENTITIES: Record<string, string[]> = {
  '@': ['&commat;'], '.': ['&period;'], '-': ['&hyphen;', '&dash;'], '_': ['&lowbar;'],
  '+': ['&plus;'], ' ': ['&nbsp;'], '&': ['&amp;'], '/': ['&sol;'], ':': ['&colon;'],
};
/** The HTML 4 Latin-1 named references, for U+00A0 to U+00FF in order. */
const LATIN1_ENTITIES = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn ' +
  'sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave ' +
  'Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN ' +
  'szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute ' +
  'icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml ' +
  'yacute thorn yuml'
).split(' ');
if (LATIN1_ENTITIES.length !== 96) throw new Error('Latin-1 entity table must have 96 entries');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hex2 = (n: number) => n.toString(16).padStart(2, '0');
/**
 * A JSON escape introducer: one or two backslashes (two = JSON nested in JSON), and only where
 * an even number of backslashes precedes it, so escaped backslash pairs before it are left intact.
 */
const JSON_ESC = '(?<=(?:^|[^\\\\])(?:\\\\\\\\)*)\\\\{1,2}';

function namedEntities(ch: string): string[] {
  const cp = ch.codePointAt(0)!;
  const latin = cp >= 0xa0 && cp <= 0xff ? [`&${LATIN1_ENTITIES[cp - 0xa0]};`] : [];
  return [...(PUNCT_ENTITIES[ch] ?? []), ...latin];
}

/** Every supported form of one character (a full code point), as regex alternatives. */
function charForms(ch: string): string[] {
  const forms = new Set<string>();
  for (const v of new Set([ch, ch.toLowerCase(), ch.toUpperCase()])) {
    forms.add(escapeRe(v));
    if ([...v].length !== 1) continue; // a case mapping to several characters (ß → SS): literal only
    const cp = v.codePointAt(0)!;
    // percent: the UTF-8 bytes, each percent-encoded or double-encoded (%25 + hex)
    forms.add([...new TextEncoder().encode(v)].map((byte) => `%(?:25)?${hex2(byte)}`).join(''));
    // JSON: one escape per UTF-16 code unit (a surrogate pair outside the BMP)
    const units = [...Array(v.length).keys()].map((i) => v.charCodeAt(i));
    forms.add(units.map((u) => `${JSON_ESC}u${u.toString(16).padStart(4, '0')}`).join(''));
    forms.add(`&#0*${cp};`); // HTML decimal reference
    forms.add(`&#x0*${cp.toString(16)};`); // HTML hex reference
    for (const named of namedEntities(v)) forms.add(escapeRe(named));
  }
  if (ch === ' ') forms.add('\\+'); // form encoding of a space
  if (ch === '/') forms.add(`${JSON_ESC}/`); // JSON may escape "/"
  if (ch === '"') forms.add(`${JSON_ESC}"`);
  if (forms.size === 0 || [...forms].some((f) => f === '')) throw new Error('empty matcher alternative');
  return [...forms];
}

/** The shared matcher: one global, case-insensitive pattern for all identifiers, or null. */
export function privateMatcher(ids: string[]): RegExp | null {
  const clean = [...new Set(ids.map((s) => s.trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length); // longest first, so a longer identifier wins
  if (!clean.length) return null;
  // [...id] iterates code points, so a character outside the BMP stays one unit
  const alternatives = clean.map((id) => [...id].map((ch) => `(?:${charForms(ch).join('|')})`).join(''));
  return new RegExp(alternatives.join('|'), 'gi');
}

const hit = (re: RegExp, text: string) => {
  re.lastIndex = 0;
  return re.test(text);
};

export const PRIVATE_PLACEHOLDER = '<PRIVATE_ID>';
/** Tried in order when an identifier could overlap the default placeholder. */
const FALLBACK_PLACEHOLDERS = ['<REDACTED>', '[PRIVATE]', '{withheld}', '█████', '▓▓▓▓▓', '■■■■■'];

/**
 * True if `id` could match text that includes any character of `ph`. A placeholder character can
 * only take part in a match literally (the encoded forms need %, \, & or # next to it, which no
 * placeholder contains), so this compares plain text, case-insensitively: the identifier lies
 * inside the placeholder, contains it, or shares an edge with it.
 */
function overlaps(id: string, ph: string): boolean {
  const a = id.toLowerCase();
  const b = ph.toLowerCase();
  if (b.includes(a) || a.includes(b)) return true;
  for (let k = 1; k < Math.min(a.length, b.length); k++) {
    if (a.endsWith(b.slice(0, k)) || a.startsWith(b.slice(-k))) return true;
  }
  return false;
}

/** The placeholder redact() uses for these identifiers: one no identifier can rematch. */
export function placeholderFor(ids: string[]): string {
  const clean = ids.map((s) => s.trim()).filter(Boolean);
  for (const ph of [PRIVATE_PLACEHOLDER, ...FALLBACK_PLACEHOLDERS]) {
    if (!clean.some((id) => overlaps(id, ph))) return ph;
  }
  throw new Error('no placeholder is safe for the configured identifiers');
}

const textRedact = (text: string, re: RegExp, ph: string) => text.replace(re, ph);

const isJson = (text: string) => {
  if (text.trim() === '') return false;
  try { JSON.parse(text); return true; } catch { return false; }
};
const looksStructured = (text: string) => /^\s*[[{]/.test(text);

/**
 * Redact one JSON value (a document, a line, or a scalar), keeping its formatting: whitespace,
 * separators and every unchanged token are copied byte for byte. A string is decoded, redacted
 * (recursively, if it holds a JSON object or array) and re-encoded only if it changed; a number
 * containing an identifier becomes the placeholder as a string, so the JSON stays valid.
 *
 * Object keys are redacted without collisions: within each object, unchanged (public) keys are
 * reserved first, and a redacted key takes the first free name of `<placeholder>`,
 * `<placeholder>#2`, `<placeholder>#3`, ... that redacts to itself. Different keys never merge,
 * so parsing the output keeps every value. The input must already be valid JSON.
 */
const MAX_KEY_SUFFIX = 100_000;

function redactJson(raw: string, re: RegExp, ph: string): string {
  let i = 0;
  const ws = () => {
    const start = i;
    while (i < raw.length && ' \t\n\r'.includes(raw[i]!)) i++;
    return raw.slice(start, i);
  };
  const stringToken = () => {
    let j = i + 1;
    while (raw[j] !== '"') j += raw[j] === '\\' ? 2 : 1;
    const token = raw.slice(i, j + 1);
    i = j + 1;
    return { token, value: JSON.parse(token) as string };
  };
  const number = /-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

  const value = (): string => {
    const c = raw[i];
    if (c === '{') return object();
    if (c === '[') return array();
    if (c === '"') {
      const { token, value: v } = stringToken();
      const r = redactDecoded(v, re, ph);
      return r === v ? token : JSON.stringify(r);
    }
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
      number.lastIndex = i;
      const token = number.exec(raw)![0];
      i += token.length;
      return hit(re, token) ? JSON.stringify(ph) : token;
    }
    for (const literal of ['true', 'false', 'null']) {
      if (raw.startsWith(literal, i)) {
        i += literal.length;
        return literal;
      }
    }
    throw new Error(`unexpected JSON at ${i}`); // unreachable for valid JSON
  };

  const array = (): string => {
    let out = '[';
    i++;
    out += ws();
    if (raw[i] === ']') {
      i++;
      return `${out}]`;
    }
    for (;;) {
      out += value() + ws();
      if (raw[i] === ',') {
        i++;
        out += `,${ws()}`;
        continue;
      }
      i++; // ']'
      return `${out}]`;
    }
  };

  const object = (): string => {
    i++;
    const lead = ws();
    if (raw[i] === '}') {
      i++;
      return `{${lead}}`;
    }
    const members: Array<{ pre: string; key: { token: string; value: string }; tail: string }> = [];
    let pre = lead;
    for (;;) {
      const key = stringToken();
      const beforeColon = ws();
      i++; // ':'
      const afterColon = ws();
      const v = value();
      members.push({ pre, key, tail: `${beforeColon}:${afterColon}${v}${ws()}` });
      if (raw[i] === ',') {
        i++;
        pre = ws();
        continue;
      }
      i++; // '}'
      break;
    }
    const redacted = members.map((m) => redactDecoded(m.key.value, re, ph));
    const used = new Set(members.filter((m, k) => redacted[k] === m.key.value).map((m) => m.key.value));
    const keys = members.map((m, k) => {
      const base = redacted[k]!;
      if (base === m.key.value) return m.key.token; // a public key: never renamed
      let name = base;
      for (let n = 2; used.has(name) || redactDecoded(name, re, ph) !== name; n++) {
        if (n > MAX_KEY_SUFFIX) throw new Error('no collision-free name for a redacted key');
        name = `${base}#${n}`;
      }
      used.add(name);
      return JSON.stringify(name);
    });
    return `{${members.map((m, k) => `${m.pre}${keys[k]}${m.tail}`).join(',')}}`;
  };

  const lead = ws();
  const v = value();
  return lead + v + ws();
}

/**
 * A decoded string value: an object or array inside it is redacted structurally, anything else
 * as text (a scalar inside a string stays text, so no quotes are added to the string's content).
 */
function redactDecoded(value: string, re: RegExp, ph: string): string {
  if (looksStructured(value) && isJson(value)) return redactJson(value, re, ph);
  return textRedact(value, re, ph);
}

/** One pass: valid JSON (whole text, or per line) structurally, everything else as text. */
function redactPass(text: string, re: RegExp, ph: string): string {
  if (isJson(text)) return redactJson(text, re, ph);
  return text
    .split('\n')
    .map((line) => (isJson(line) ? redactJson(line, re, ph) : textRedact(line, re, ph)))
    .join('\n');
}

/**
 * Replace every identifier occurrence with a placeholder, for the eval's own logs. Valid JSON (a
 * whole document, or one line, including a bare number or string) is redacted token by token on
 * its decoded values, so it still parses and the decoded text around each identifier is
 * unchanged; other text is redacted in place. The placeholder can't rematch an identifier, so
 * redact() is idempotent. If anything were still detectable after one clean-up pass, the whole
 * text is withheld rather than returned (withheldOutput()).
 */
export function redact(text: string, ids: string[]): string {
  const re = privateMatcher(ids);
  if (re === null) return text;
  const ph = placeholderFor(ids);
  try {
    let out = redactPass(text, re, ph);
    if (redactPass(out, re, ph) !== out) out = textRedact(out, re, ph); // raw leftovers, e.g. across tokens
    if (redactPass(out, re, ph) !== out) return withheldOutput(text, ids); // never return a detectable identifier
    return out;
  } catch {
    return withheldOutput(text, ids); // e.g. no collision-free key name: withhold, never hang or leak
  }
}

/**
 * What redact() returns if redaction ever failed to converge: the whole text withheld. Valid JSON
 * stays valid (a JSON document, or each JSON line, becomes the placeholder as a JSON string);
 * other lines become the bare placeholder. Exported so the fallback can be tested directly.
 */
export function withheldOutput(text: string, ids: string[]): string {
  const ph = placeholderFor(ids);
  if (isJson(text)) return JSON.stringify(ph);
  return text.split('\n').map((line) => (isJson(line) ? JSON.stringify(ph) : ph)).join('\n');
}

/**
 * True if the text holds any supported form of any identifier, raw or inside a decoded JSON
 * value. Defined as "redact() would change it", so detection and redaction inspect the same
 * values and redact() removes everything this flags.
 */
export function containsPrivate(text: string, ids: string[]): boolean {
  return redact(text, ids) !== text;
}

/**
 * Review flag, separate from containsPrivate() on purpose: the number of places where an
 * identifier appears base64-encoded (standard or URL-safe alphabet, any byte alignment).
 * These are NOT redacted; a non-zero count means a person should review the log. Returns a
 * count only, never the value. Identifiers too short to give a distinctive base64 core
 * (under 6 characters) are skipped.
 */
export function base64Hits(text: string, ids: string[]): number {
  let hits = 0;
  for (const id of new Set(ids.map((s) => s.trim()).filter((s) => s.length >= 6))) {
    const cores = new Set<string>();
    for (const variant of new Set([id, id.toLowerCase()])) {
      const bytes = new TextEncoder().encode(variant);
      for (let shift = 0; shift < 3; shift++) {
        // the identifier preceded by `shift` bytes: keep only output characters fully determined by it
        const padded = new Uint8Array(shift + bytes.length);
        padded.set(bytes, shift);
        const b64 = Buffer.from(padded).toString('base64').replace(/=+$/, '');
        const start = Math.ceil((shift * 4) / 3);
        const end = Math.floor(((shift + bytes.length) * 4) / 3);
        const core = b64.slice(start, end);
        if (core.length >= 8) {
          cores.add(core);
          cores.add(core.replace(/\+/g, '-').replace(/\//g, '_')); // base64url
        }
      }
    }
    for (const core of cores) hits += text.split(core).length - 1;
  }
  return hits;
}
