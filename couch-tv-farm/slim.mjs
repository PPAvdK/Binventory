// Makes the built Samsung app lighter to start: only English and Dutch words, and no comments or spare
// spaces in the scripts. Nothing is renamed or reordered. Run after samsung/build.py:
//   node slim.mjs <couch-tv folder>     (needs esbuild and acorn)
import fs from "fs";
import path from "path";
import { createRequire } from "module";
const req = createRequire(process.env.TOOLS ? path.join(process.env.TOOLS, "x.js") : import.meta.url);
const esbuild = req("esbuild"), acorn = req("acorn");
const app = path.join(process.argv[2], "build/samsung/app");
const KEEP = new Set(["en", "en-GB", "nl"]);
const DROP = new Set(["es", "es-MX", "it", "de", "fr", "tr", "sr-Latn-RS", "pl", "cs", "he", "ar", "pt", "ro", "bg", "zh-CN", "ko"]);

function walk(n, f) {
  if (!n || typeof n.type !== "string") return;
  if (f(n) === false) return;
  for (const k of Object.keys(n)) {
    const v = n[k];
    if (Array.isArray(v)) v.forEach((x) => x && walk(x, f)); else if (v && typeof v === "object") walk(v, f);
  }
}
const keyOf = (p) => (p.key.type === "Identifier" ? p.key.name : p.key.value);
function cut(src, spans) {
  spans.sort((a, b) => b[0] - a[0]);
  for (const [from, to] of spans) src = src.slice(0, from) + src.slice(to);
  return src;
}
function words(src) {   // rows such as { es: "...", nl: "..." }: only the languages kept
  const spans = [];
  walk(acorn.parse(src, { ecmaVersion: 5 }), (n) => {
    if (n.type !== "ObjectExpression" || n.properties.filter((p) => DROP.has(keyOf(p))).length < 5) return;
    const left = n.properties.filter((p) => !DROP.has(keyOf(p)));
    spans.push([n.start, n.end, "{" + left.map((p) => src.slice(p.start, p.end)).join(",") + "}"]);
    return false;
  });
  spans.sort((a, b) => b[0] - a[0]);
  for (const [from, to, text] of spans) src = src.slice(0, from) + text + src.slice(to);
  return src;
}
function i18n(src) {
  const spans = [];
  walk(acorn.parse(src, { ecmaVersion: 5 }), (n) => {
    if (n.type === "ExpressionStatement" && n.expression.type === "AssignmentExpression" && n.expression.left.type === "MemberExpression" &&
      n.expression.left.object.name === "S" && n.expression.right.type === "ObjectExpression") {
      const p = n.expression.left.property;
      if (!KEEP.has(p.name || p.value)) spans.push([n.start, n.end]);
      return false;
    }
    // "for (var k in S.en) if (!(k in S.fr)) S.fr[k] = S.en[k]": the fallback of a language that went
    if (n.type === "ForInStatement" && /\bS\.en\b/.test(src.slice(n.right.start, n.right.end)) && [...DROP].some((l) => src.slice(n.body.start, n.body.end).includes("S." + l))) { spans.push([n.start, n.end]); return false; }
    if (n.type === "VariableDeclarator" && n.id.name === "LANGS") {
      const el = n.init.elements;
      el.forEach((e) => { if (!KEEP.has(e.properties.find((p) => keyOf(p) === "id").value.value)) spans.push([e.start, src[e.end] === "," ? e.end + 1 : e.end]); });
      return false;
    }
  });
  if (spans.length < 20) throw Error("i18n.js looks different: " + spans.length);
  return cut(src, spans);
}
let before = 0, after = 0;
const each = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
  const f = path.join(dir, e.name);
  if (e.isDirectory()) return each(f);
  if (!e.name.endsWith(".js")) return;
  let s = fs.readFileSync(f, "utf8");
  before += Buffer.byteLength(s);
  if (e.name === "i18n.js") s = i18n(s);
  if (["caps-words.js", "widget-lines.js", "matter-words.js"].includes(e.name)) s = words(s);
  s = esbuild.transformSync(s, { minifyWhitespace: true, charset: "utf8", legalComments: "none" }).code;
  after += Buffer.byteLength(s);
  fs.writeFileSync(f, s);
});
each(app);
// pages the TV never opens, and the old weather layer the farm took the place of
for (const f of ["jsqr.js", "phone-words.js", "ambient-weather.js"]) {
  const p = path.join(app, f);
  if (!fs.existsSync(p)) continue;
  const used = fs.readdirSync(app).filter((n) => /\.(html|js)$/.test(n) && n !== f && fs.readFileSync(path.join(app, n), "utf8").includes(f));
  if (used.length) { console.log("kept", f, "(used by " + used.join(", ") + ")"); continue; }
  after -= fs.statSync(p).size;
  fs.rmSync(p);
}
console.log(`scripts: ${Math.round(before / 1024)} KB to ${Math.round(after / 1024)} KB`);
