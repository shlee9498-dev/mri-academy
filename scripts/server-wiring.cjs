// 운영(server.js)이 모듈마다 실제로 넘기는 것을 소스에서 읽는다 — 시험이 운영에 없는 것을 넘겨 가려지지 않게(group-world · server-wiring.test).
"use strict";
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");

// 주석 · 글자를 같은 길이의 빈칸으로 — 괄호와 쉼표만 믿고 셀 수 있게(정규식은 / 앞 글자로 가른다)
function blank(src) {
  let out = "", i = 0; const stack = [];
  const put = (s) => { out += s.replace(/[^\n]/g, " "); };
  const tpl = () => { while (i < src.length) { if (src[i] === "\\") { put(src.slice(i, i + 2)); i += 2; } else if (src[i] === "`") { out += "`"; i++; return; } else if (src.startsWith("${", i)) { out += "  "; i += 2; stack.push(1); return; } else { put(src[i++]); } } };
  while (i < src.length) {
    const c = src[i], two = src.slice(i, i + 2);
    if (two === "//") { const e = src.indexOf("\n", i); const j = e < 0 ? src.length : e; put(src.slice(i, j)); i = j; }
    else if (two === "/*") { const j = src.indexOf("*/", i) + 2; put(src.slice(i, j)); i = j; }
    else if (c === '"' || c === "'") { let j = i + 1; while (src[j] !== c) j += src[j] === "\\" ? 2 : 1; out += c; put(src.slice(i + 1, j)); out += c; i = j + 1; }
    else if (c === "`") { out += "`"; i++; tpl(); }
    else if (c === "/" && /[=(,:;!&|?{}\[\n>]$|return$/.test(out.trimEnd().slice(-6) || "\n")) { let j = i + 1, cls = false; while (src[j] !== "/" || cls) { if (src[j] === "\\") j++; else if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false; j++; } put(src.slice(i, j + 1)); i = j + 1; }
    else if (stack.length && c === "{") { stack[stack.length - 1]++; out += c; i++; }
    else if (stack.length && c === "}") { if (--stack[stack.length - 1] === 0) { stack.pop(); out += " "; i++; tpl(); } else { out += c; i++; } }
    else { out += c; i++; }
  }
  return out;
}
// open 자리의 괄호가 닫히는 자리
function close(s, open) { let d = 0; for (let i = open; i < s.length; i++) { if ("([{".includes(s[i])) d++; else if (")]}".includes(s[i]) && --d === 0) return i; } return -1; }
function parts(s) { const out = []; let d = 0, c = ""; for (const ch of s) { if ("([{".includes(ch)) d++; if (")]}".includes(ch)) d--; if (ch === "," && !d) { out.push(c); c = ""; } else c += ch; } out.push(c); return out.map((x) => x.trim()).filter(Boolean); }
const keysOf = (body) => parts(body).map((p) => (p.startsWith("...") ? p : /^(?:async\s+)?([\w$]+)/.exec(p)?.[1])).filter(Boolean);

// server.js 의 모듈 호출 전부 — [{ file, keys }]. 모듈을 변수에 담아 부르는 것(const m = require(…); m.create({…}))도 찾는다
let cache = null;
const mounts = () => (cache = cache || scan());
function scan() {
  const raw = read("server.js"), s = blank(raw), out = [], names = new Map();
  const callAt = (file, from) => {
    const m = /^(?:\.[\w$]+)?\(/.exec(s.slice(from)); if (!m) return;
    const a = from + m[0].length - 1, args = s.slice(a + 1, close(s, a)), at = args.search(/(^|,)\s*\{/); if (at < 0) return;
    const b = a + 1 + s.slice(a + 1).indexOf("{", at); out.push({ file, keys: keysOf(s.slice(b + 1, close(s, b))) });
  };
  for (const m of raw.matchAll(/require\("\.\/([\w-]+\.cjs)"\)/g)) {
    if (s[m.index] !== "r") continue;                              // 주석 안
    const end = m.index + m[0].length, v = /const\s+([\w$]+)\s*=\s*$/.exec(s.slice(0, m.index)), d = /const\s*\{([^}]*)\}\s*=\s*$/.exec(s.slice(0, m.index));
    if (v && s[end] === ";") names.set(v[1], m[1]); else if (d) for (const n of parts(d[1])) names.set(n.split(":").pop().trim(), m[1]); else callAt(m[1], end);
  }
  for (const [n, file] of names) for (const m of s.matchAll(new RegExp(`(?<![\\w$.])${n.replace(/[\\$]/g, "\\$&")}(?=\\(|\\.(?:create|mount)[\\w$]*\\()`, "g"))) callAt(file, m.index + n.length);
  return out;
}
// 모듈이 deps 에서 꺼내 쓰는 이름 — const { a, b } = deps · deps.a · function mount(app, { a, b })
function wants(file) {
  const s = blank(read(file)), out = new Set();
  for (const m of s.matchAll(/\{([^{}]*)\}\s*=\s*deps\b(?!\.)/g)) for (const k of keysOf(m[1])) if (!k.startsWith("...")) out.add(k);
  for (const m of s.matchAll(/(?<![\w$.])deps\??\.([\w$]+)/g)) out.add(m[1]);
  for (const m of s.matchAll(/function\s+(?:mount|create)[\w$]*\((?:app,\s*)?\{/g)) { const b = m.index + m[0].length - 1; for (const k of keysOf(s.slice(b + 1, close(s, b)))) out.add(k); }
  return [...out];
}
// 시험이 만든 것 가운데 운영도 넘기는 것만 남긴다 — 운영에서 빠졌으면 시험에서도 빠진다
function wired(file, deps) {
  const m = mounts().find((x) => x.file === file);
  if (!m) throw new Error(`server.js 에서 ${file} 를 부르는 곳을 못 찾았다`);
  return Object.fromEntries(Object.entries(deps).filter(([k]) => m.keys.includes(k)));
}
module.exports = { mounts, wants, wired };
