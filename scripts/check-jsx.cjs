#!/usr/bin/env node
// Static check of src/: syntax, relative imports resolve, named imports exist, no undefined identifiers.
// This stands in for `vite build` where the platform's native build tools cannot run. It is not a type checker and does not execute anything.
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const root = path.join(__dirname, '..', 'src');
const GLOBALS = new Set(['window','document','console','Promise','Math','Date','JSON','Object','Array','String','Number','Boolean','Set','Map','WeakMap','URL','URLSearchParams','Blob','FormData','File','FileReader',
  'fetch','navigator','localStorage','sessionStorage','setTimeout','clearTimeout','setInterval','clearInterval','Intl','Error','TypeError','parseInt','parseFloat','isNaN','isFinite','encodeURIComponent','decodeURIComponent',
  'atob','btoa','crypto','requestAnimationFrame','cancelAnimationFrame','undefined','NaN','Infinity','globalThis','alert','confirm','prompt','location','history','Image','Event','CustomEvent','AbortController',
  'TextEncoder','TextDecoder','Uint8Array','ArrayBuffer','Symbol','RegExp','Number','BigInt','structuredClone','performance','queueMicrotask','matchMedia','getComputedStyle','HTMLElement','IntersectionObserver','ResizeObserver',
  'MutationObserver','Notification','BroadcastChannel','XMLHttpRequest','screen','process','module','require','__dirname','import','arguments','React','escape','unescape','self','top','open','print','scroll','scrollTo']);

function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])); }
const files = walk(root).filter((f) => /\.(jsx?|mjs)$/.test(f));
let errors = 0;
const err = (f, msg) => { errors++; console.error(`  ERROR ${path.relative(root, f)}: ${msg}`); };

const asts = new Map(); const exportsOf = new Map();
function parse(f) {
  const code = fs.readFileSync(f, 'utf8');
  try { return parser.parse(code, { sourceType: 'module', plugins: ['jsx'], errorRecovery: false }); }
  catch (e) { err(f, `syntax: ${e.message}`); return null; }
}
for (const f of files) {
  const ast = parse(f); if (!ast) continue;
  asts.set(f, ast);
  const ex = { named: new Set(), default: false, star: false };
  for (const n of ast.program.body) {
    if (n.type === 'ExportDefaultDeclaration') ex.default = true;
    if (n.type === 'ExportAllDeclaration') ex.star = true;
    if (n.type === 'ExportNamedDeclaration') {
      if (n.declaration) {
        const d = n.declaration;
        if (d.id) ex.named.add(d.id.name);
        if (d.declarations) d.declarations.forEach((x) => { if (x.id.name) ex.named.add(x.id.name); else if (x.id.properties) x.id.properties.forEach((p) => ex.named.add(p.value?.name)); });
      }
      (n.specifiers || []).forEach((s) => { ex.named.add(s.exported.name); if (s.exported.name === 'default') ex.default = true; });
    }
  }
  exportsOf.set(f, ex);
}
function resolve(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, base + '.js', base + '.jsx', path.join(base, 'index.js'), path.join(base, 'index.jsx')]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}
for (const [f, ast] of asts) {
  traverse(ast, {
    ImportDeclaration(p) {
      const spec = p.node.source.value;
      if (!spec.startsWith('.')) return;
      const target = resolve(f, spec);
      if (!target) { if (!/\.(css|svg|png|json)$/.test(spec)) err(f, `cannot resolve import '${spec}'`); return; }
      const ex = exportsOf.get(target); if (!ex) return;
      for (const s of p.node.specifiers) {
        if (s.type === 'ImportDefaultSpecifier' && !ex.default) err(f, `'${spec}' has no default export`);
        if (s.type === 'ImportSpecifier' && !ex.star && !ex.named.has(s.imported.name)) err(f, `'${spec}' does not export '${s.imported.name}'`);
      }
    },
    ReferencedIdentifier(p) {
      const name = p.node.name;
      if (p.isJSXIdentifier() && !/^[A-Z]/.test(name)) return;   // html tags and attributes
      if (p.isJSXIdentifier() && p.parentPath.isJSXAttribute()) return;
      if (GLOBALS.has(name) || p.scope.hasBinding(name)) return;
      err(f, `undefined identifier '${name}' (line ${p.node.loc?.start.line})`);
    },
  });
}
console.log(`${files.length} files checked, ${errors} error(s).`);
process.exit(errors ? 1 : 0);
