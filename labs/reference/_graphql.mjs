// Shared dependency-free GraphQL parser for reference labs: one operation (query or
// mutation, optionally named, variable definitions skipped), fields, aliases, arguments
// (strings, numbers, booleans, enums, $variables), inline fragments. Returns
// { operation, selections }.

function tokenize(src) {
  const re = /\s+|#[^\n]*|,|(\.\.\.|[{}()\[\]:!$=@])|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?)|([_A-Za-z][_0-9A-Za-z]*)/gy;
  const out = [];
  let m;
  while (re.lastIndex < src.length) {
    const at = re.lastIndex;
    if (!(m = re.exec(src)) || re.lastIndex === at) throw new Error(`Syntax Error: unexpected character at ${at}`);
    if (m[1]) out.push({ k: 'p', v: m[1] });
    else if (m[2]) out.push({ k: 's', v: JSON.parse(m[2]) });
    else if (m[3]) out.push({ k: 'n', v: Number(m[3]) });
    else if (m[4]) out.push({ k: 'name', v: m[4] });
  }
  return out;
}
export function parse(src) {
  const t = tokenize(src);
  let i = 0;
  const peek = (v) => t[i] && t[i].v === v && (t[i].k === 'p' || t[i].k === 'name');
  const eat = (v) => {
    if (!peek(v)) throw new Error(`Syntax Error: expected "${v}"`);
    i++;
  };
  const name = () => {
    if (t[i]?.k !== 'name') throw new Error('Syntax Error: expected a name');
    return t[i++].v;
  };
  const value = () => {
    const tok = t[i++];
    if (!tok) throw new Error('Syntax Error: unexpected end');
    if (tok.v === '$') return { variable: name() };
    if (tok.k === 's' || tok.k === 'n') return tok.v;
    if (tok.k === 'name') return tok.v === 'true' ? true : tok.v === 'false' ? false : tok.v === 'null' ? null : tok.v;
    throw new Error('Syntax Error: unsupported value');
  };
  const selectionSet = () => {
    eat('{');
    const sel = [];
    while (!peek('}')) {
      if (peek('...')) {
        i++;
        eat('on');
        sel.push({ on: name(), selections: selectionSet() });
        continue;
      }
      let alias = name();
      let fname = alias;
      if (peek(':')) {
        i++;
        fname = name();
      }
      const args = {};
      if (peek('(')) {
        i++;
        while (!peek(')')) {
          const a = name();
          eat(':');
          args[a] = value();
        }
        i++;
      }
      sel.push({ alias, name: fname, args, selections: peek('{') ? selectionSet() : undefined });
    }
    i++;
    return sel;
  };
  let operation = 'query';
  if (peek('query') || peek('mutation')) {
    operation = t[i++].v;
    if (t[i]?.k === 'name') i++;
    if (peek('(')) while (!peek(')') || (i++, false)) i++; // skip variable definitions
  }
  return { operation, selections: selectionSet() };
}
