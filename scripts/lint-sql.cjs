#!/usr/bin/env node
// Static checks for the migrations. This is NOT a SQL parser and NOT a substitute for running them against Postgres.
// It catches the typo classes that are cheap to catch: unbalanced $$ / parentheses, calls to functions or tables that no migration defines,
// and GRANT signatures whose parameter count does not match any definition.
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'supabase', 'migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
let errors = 0;
const err = (f, msg) => { errors++; console.error(`  ERROR ${f}: ${msg}`); };

// remove comments and single-quoted strings (keeps $$ bodies, which we also scan)
function strip(sql) {
  let out = '', i = 0;
  while (i < sql.length) {
    if (sql.startsWith('--', i)) { while (i < sql.length && sql[i] !== '\n') i++; continue; }
    if (sql[i] === "'") { i++; while (i < sql.length) { if (sql[i] === "'" && sql[i + 1] === "'") { i += 2; continue; } if (sql[i] === "'") { i++; break; } i++; } out += "''"; continue; }
    out += sql[i++];
  }
  return out;
}

const defined = new Map();   // function name -> Set of param counts
const relations = new Set(); // tables, views, sequences, types
const builtinRelLike = new Set(['gen_random_uuid']);
const all = files.map((f) => ({ f, raw: fs.readFileSync(path.join(dir, f), 'utf8') }));

function topLevelCount(s) {
  s = s.trim(); if (!s) return 0;
  let depth = 0, n = 1;
  for (const ch of s) { if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--; else if (ch === ',' && depth === 0) n++; }
  return n;
}
for (const { raw } of all) {
  const s = strip(raw);
  for (const m of s.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(([\s\S]*?)\)\s*(?:returns|language|as\b)/gi)) {
    if (!defined.has(m[1])) defined.set(m[1], new Set());
    defined.get(m[1]).add(topLevelCount(m[2]));
  }
  for (const m of s.matchAll(/create\s+(?:or\s+replace\s+)?(?:table|view|sequence|type)\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)) relations.add(m[1]);
  for (const m of s.matchAll(/create\s+type\s+public\.(\w+)/gi)) relations.add(m[1]);
}

for (const { f, raw } of all) {
  console.log(`checking ${f}`);
  const dollars = (raw.match(/\$\$/g) || []).length;
  if (dollars % 2) err(f, `unbalanced $$ (${dollars})`);
  // parentheses balance, per statement-ish: whole file
  const s = strip(raw);
  let depth = 0, line = 1;
  for (const ch of s) { if (ch === '\n') line++; if (ch === '(') depth++; if (ch === ')') { depth--; if (depth < 0) { err(f, `extra ')' near line ${line}`); depth = 0; } } }
  if (depth !== 0) err(f, `unbalanced parentheses (${depth})`);

  // calls: public.name( ...  -> must be a function or relation defined by some migration
  for (const m of s.matchAll(/public\.(\w+)\s*\(/g)) {
    const n = m[1];
    if (defined.has(n) || relations.has(n) || builtinRelLike.has(n)) continue;
    // tables created in earlier migrations (0001..0005) are captured above; anything else is suspicious
    err(f, `unknown public.${n}( ... ) - no function/table/view with that name is created by any migration`);
  }
  // arg-count check for direct calls with simple args is too fragile; check GRANT signatures instead
  for (const g of s.matchAll(/grant\s+execute\s+on\s+function\s+([\s\S]*?)\s+to\s+[a-z_, ]+;/gi)) {
    for (const sig of g[1].matchAll(/public\.(\w+)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
      const n = sig[1], c = topLevelCount(sig[2]);
      if (!defined.has(n)) err(f, `GRANT on unknown function ${n}`);
      else if (!defined.get(n).has(c)) err(f, `GRANT ${n}(${c} args) matches no definition (defined with ${[...defined.get(n)].join('/')} args)`);
    }
  }
}
// every create function must be unique by (name, argcount) unless "or replace"
const seen = new Map();
for (const { f, raw } of all) {
  const s = strip(raw);
  for (const m of s.matchAll(/create\s+(or\s+replace\s+)?function\s+public\.(\w+)\s*\(([\s\S]*?)\)\s*(?:returns|language|as\b)/gi)) {
    const key = `${m[2]}/${topLevelCount(m[3])}`;
    if (!m[1] && seen.has(key)) err(f, `function ${key} created twice without OR REPLACE (first in ${seen.get(key)})`);
    seen.set(key, f);
  }
}
// the scenario tests must only call functions/tables that exist
const tdir = path.join(__dirname, '..', 'supabase', 'tests');
for (const f of fs.existsSync(tdir) ? fs.readdirSync(tdir).filter((x) => x.endsWith('.sql')) : []) {
  console.log(`checking tests/${f}`);
  const raw = fs.readFileSync(path.join(tdir, f), 'utf8');
  if ((raw.match(/\$\$/g) || []).length % 2) err(f, 'unbalanced $$');
  const s = strip(raw);
  for (const m of s.matchAll(/public\.(\w+)\s*[(\s,;)]/g)) {
    const n = m[1];
    if (!defined.has(n) && !relations.has(n)) err(f, `test references unknown public.${n}`);
  }
}
console.log(`\n${files.length} files, ${defined.size} functions, ${relations.size} relations checked. ${errors} error(s).`);
process.exit(errors ? 1 : 0);
