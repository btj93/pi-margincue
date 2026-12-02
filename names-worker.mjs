// names-worker.ts
import { parentPort } from "node:worker_threads";

// repo-index.ts
import { execFile } from "node:child_process";
import { homedir } from "node:os";

// core/grounding.ts
var STOP = new Set(["of", "the", "a", "an", "and", "to", "in", "on", "for", "de", "la", "le", "du", "des", "et"]);
var WHERE_RANK = { symbol: 0, name: 1, path: 2 };
var NEAR_RANK = { name: 0, symbol: 1, path: 2 };
var COMMON = new Set(`i a an the this that these those it its we you your my our they their he she his her
all any some each every no not none one two three first next then also but and or so if when while after before
yes ok okay please thanks hello hi let lets now here there what which who why how where make build create add fix
use using see seeing note maybe just even only still again very more most much many few other another same such
can could should would will must may might do does did done is are was were be been being have has had get got
monday tuesday wednesday thursday friday saturday sunday january february march april june july august september
october november december english french api cli ui ux url json yaml html css sql pr prs llm ai ml`.split(/\s+/));
var VAGUE = new Set([
  "data",
  "thing",
  "things",
  "stuff",
  "item",
  "items",
  "value",
  "values",
  "state",
  "states",
  "error",
  "errors",
  "event",
  "events",
  "result",
  "results",
  "option",
  "options",
  "config",
  "setting",
  "settings",
  "string",
  "number",
  "object",
  "array",
  "list",
  "type",
  "types",
  "model",
  "models",
  "file",
  "files",
  "part",
  "parts",
  "level",
  "levels",
  "example",
  "examples",
  "problem",
  "problems",
  "program",
  "feature",
  "features",
  "system",
  "systems",
  "logging",
  "analytics",
  "logs",
  "test",
  "tests",
  "page",
  "pages",
  "user",
  "users",
  "should",
  "would",
  "could",
  "there",
  "their",
  "these",
  "those",
  "where",
  "which",
  "while",
  "about",
  "other",
  "session",
  "sessions",
  "request",
  "requests",
  "response",
  "responses",
  "client",
  "clients",
  "server",
  "servers",
  "message",
  "messages",
  "agent",
  "agents",
  "prompt",
  "prompts",
  "token",
  "tokens",
  "task",
  "tasks",
  "worker",
  "workers",
  "thread",
  "threads",
  "stream",
  "streams",
  "handler",
  "handlers",
  "service",
  "services",
  "manager",
  "controller",
  "component",
  "components",
  "module",
  "modules",
  "plugin",
  "plugins",
  "profile",
  "profiles",
  "context",
  "record",
  "records",
  "entry",
  "entries",
  "index",
  "table",
  "tables",
  "field",
  "fields",
  "column",
  "columns",
  "screen",
  "screens",
  "window",
  "windows",
  "panel",
  "panels",
  "button",
  "buttons",
  "layout",
  "layouts",
  "design",
  "render",
  "rendering",
  "image",
  "images",
  "video",
  "videos",
  "report",
  "reports",
  "review",
  "reviews",
  "check",
  "checks",
  "build",
  "builds",
  "script",
  "scripts",
  "command",
  "commands",
  "process",
  "action",
  "actions",
  "option",
  "store",
  "cache",
  "queue",
  "queues",
  "parser",
  "reader",
  "writer",
  "builder",
  "runner",
  "helper",
  "helpers",
  "utils",
  "source",
  "sources",
  "output",
  "outputs",
  "input",
  "inputs",
  "decision",
  "decisions",
  "question",
  "questions",
  "answer",
  "answers",
  "change",
  "changes",
  "update",
  "updates",
  "version",
  "versions",
  "section",
  "sections",
  "status",
  "flag",
  "flags",
  "step",
  "steps",
  "line",
  "lines",
  "words",
  "names",
  "paths",
  "modes",
  "views",
  "label",
  "labels",
  "title",
  "titles",
  "color",
  "colour",
  "colors",
  "colours",
  "theme",
  "themes",
  "width",
  "height",
  "count",
  "total",
  "link",
  "links",
  "nodes",
  "point",
  "points",
  "shape",
  "shapes",
  "layer",
  "layers"
]);
function nameKey(text) {
  const flat = text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return singular(flat);
}
function singular(word) {
  if (word.length > 4 && word.endsWith("ies"))
    return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ses|xes|ches|shes)$/.test(word))
    return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us"))
    return word.slice(0, -1);
  return word;
}
function nameTokens(text) {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP.has(t)).map(singular);
}
function indexVocabulary(vocab) {
  const byKey = new Map;
  const byToken = new Map;
  vocab.entries.forEach((entry, i) => {
    const key = nameKey(entry.name);
    if (key.length < 2)
      return;
    push(byKey, key, i);
    for (const token of new Set(nameTokens(entry.name)))
      if (token.length >= 3)
        push(byToken, token, i);
  });
  const byBase = new Map;
  vocab.files.forEach((path, i) => push(byBase, path.slice(path.lastIndexOf("/") + 1).toLowerCase(), i));
  return { vocab, byKey, byToken, paths: new Set(vocab.files), byBase };
}
function push(map, key, value) {
  const list = map.get(key);
  if (list)
    list.push(value);
  else
    map.set(key, [value]);
}
var PATHISH = /(?<![\w$./-])(?:[A-Za-z_$][\w$-]*(?:[./][\w$-]+)+\/?|[A-Za-z_$][\w$-]*\/)(?![\w$])/g;
var IDENT = /(?<![\w$])(?:[a-z][a-z0-9]*[A-Z][\w$]*|[A-Za-z][a-z0-9]*_[\w$]+)(?![\w$])/g;
var PASCAL = /(?<![\w$])[A-Z][a-z0-9]+[A-Z][\w$]*(?![\w$])/g;
var QUOTED = /(?<![\p{L}\p{N}])(['"‘“`])([^'"‘’“”`\n]{2,40})(['"’”`])(?![\p{L}\p{N}])/gu;
var PROPER = /(?<![\p{L}\p{N}_'’-])(?:\p{Lu}[\p{Ll}\p{N}'’]+|\p{Lu}{2,}\p{Ll}*)(?:\s(?:(?:of|the|de|la|du)\s)?\p{Lu}[\p{Ll}\p{N}'’]+)*(?![\p{L}\p{N}_-])/gu;
var WORD = /(?<![\p{L}\p{N}_'’-])\p{Ll}{5,}(?![\p{L}\p{N}_-])/gu;
function sentenceStart(text, at) {
  const before = text.slice(0, at).replace(/[\s"'“‘(\[*_-]+$/u, "");
  return before === "" || /[.!?:;\n]$/.test(before);
}
function candidates(text) {
  const out = [];
  const taken = [];
  const add = (c) => {
    if (taken.some(([x, y]) => c.start < y && x < c.end))
      return;
    out.push(c);
    taken.push([c.start, c.end]);
  };
  for (const m of text.matchAll(QUOTED)) {
    if (m[1] === "`" !== (m[3] === "`"))
      continue;
    const inner = m[2].trim();
    if (!inner || inner.split(/\s+/).length > 5)
      continue;
    const start = m.index + m[1].length + m[2].indexOf(inner);
    add({ phrase: inner, start, end: start + inner.length, strength: m[1] === "`" ? "code" : "quoted" });
  }
  for (const m of text.matchAll(PATHISH)) {
    const phrase = m[0].replace(/\.+$/, "");
    if (/^(?:e\.g|i\.e|etc|vs|a\.m|p\.m)$/i.test(phrase) || /^\d/.test(phrase))
      continue;
    const prose = /^[A-Za-z-]+\/[A-Za-z-]+$/.test(phrase) && !/[a-z][A-Z]|_/.test(phrase);
    if (prose && /^[A-Z][a-z]+\/[A-Z][a-z]+$/.test(phrase))
      continue;
    add({ phrase, start: m.index, end: m.index + phrase.length, strength: prose ? "prose" : "code" });
  }
  for (const m of text.matchAll(IDENT))
    add({ phrase: m[0], start: m.index, end: m.index + m[0].length, strength: "ident" });
  for (const m of text.matchAll(PASCAL))
    add({ phrase: m[0], start: m.index, end: m.index + m[0].length, strength: "proper" });
  for (const m of text.matchAll(PROPER)) {
    let phrase = m[0];
    let start = m.index;
    const words = phrase.split(/\s+/);
    if (sentenceStart(text, start) && words.length > 1 && (COMMON.has(words[0].toLowerCase()) || words[1] === "the")) {
      let k = 1;
      while (k < words.length - 1 && /^(?:of|the|de|la|du)$/.test(words[k]))
        k++;
      const skip = phrase.indexOf(words[k], words[0].length);
      start += skip;
      phrase = phrase.slice(skip);
    }
    if (phrase.split(/\s+/).length === 1 && COMMON.has(phrase.toLowerCase()))
      continue;
    add({ phrase, start, end: start + phrase.length, strength: "proper" });
  }
  for (const m of text.matchAll(WORD)) {
    if (VAGUE.has(m[0]) || COMMON.has(m[0]))
      continue;
    add({ phrase: m[0], start: m.index, end: m.index + m[0].length, strength: "word" });
  }
  return out.sort((a, b) => a.start - b.start);
}
function where(index, entries, phrase) {
  const rank = (i) => (index.vocab.entries[i].name === phrase ? 0 : 3) + WHERE_RANK[index.vocab.entries[i].kind];
  const sorted = [...entries].sort((a, b) => rank(a) - rank(b));
  const files = [];
  for (const i of sorted) {
    for (const f of index.vocab.entries[i].files) {
      const path = index.vocab.files[f];
      if (path && !files.includes(path))
        files.push(path);
      if (files.length >= 2)
        break;
    }
    if (files.length >= 2)
      break;
  }
  const best = index.vocab.entries[sorted[0]];
  return { match: best.name, kind: best.kind, files };
}
var BRANDS = new Set([
  "claude",
  "codex",
  "chatgpt",
  "openai",
  "anthropic",
  "github",
  "gitlab",
  "vercel",
  "netlify",
  "google",
  "apple",
  "microsoft",
  "windows",
  "macos",
  "linux",
  "ubuntu",
  "chrome",
  "firefox",
  "safari",
  "slack",
  "notion",
  "figma",
  "stripe",
  "aws",
  "azure",
  "docker",
  "kubernetes",
  "react",
  "next",
  "vue",
  "svelte",
  "node",
  "python",
  "vscode",
  "cursor",
  "twitter",
  "discord",
  "telegram",
  "whatsapp",
  "youtube",
  "tiktok",
  "instagram",
  "linkedin",
  "supabase",
  "firebase",
  "postgres"
]);
var GENERIC_HEAD = new Set([
  "app",
  "page",
  "screen",
  "view",
  "panel",
  "button",
  "file",
  "tool",
  "list",
  "table",
  "form",
  "modal",
  "dialog",
  "window",
  "tab",
  "menu",
  "card",
  "row",
  "field",
  "section",
  "component",
  "module",
  "service",
  "server",
  "client",
  "api",
  "endpoint",
  "script",
  "test",
  "model",
  "store",
  "hook",
  "helper",
  "util",
  "manager",
  "handler",
  "feature",
  "mode",
  "version",
  "project",
  "plugin",
  "extension",
  "system",
  "setting",
  "option",
  "thing"
]);
function nearest(index, phrase, prose = false) {
  const words = nameTokens(phrase);
  const head = words.at(-1) ?? "";
  const tokens = [...new Set(words)].filter((t) => t.length >= 4 || prose && t === head && t.length >= 3);
  if (!tokens.length || prose && !tokens.includes(head))
    return [];
  const generic = GENERIC_HEAD.has(head);
  const score = new Map;
  for (const token of tokens) {
    for (const i of (index.byToken.get(token) ?? []).slice(0, 400))
      score.set(i, (score.get(i) ?? 0) + 1);
  }
  const endsLikePhrase = (i) => nameTokens(index.vocab.entries[i].name).at(-1) === head ? 0 : 1;
  const ranked = [...score.entries()].sort(([a, sa], [b, sb]) => {
    if (sb !== sa)
      return sb - sa;
    const ea = index.vocab.entries[a];
    const eb = index.vocab.entries[b];
    return endsLikePhrase(a) - endsLikePhrase(b) || NEAR_RANK[ea.kind] - NEAR_RANK[eb.kind] || ea.name.length - eb.name.length;
  });
  const out = [];
  const seen = new Set([nameKey(phrase)]);
  for (const [i] of ranked) {
    const entry = index.vocab.entries[i];
    const key = nameKey(entry.name);
    if (seen.has(key))
      continue;
    if (prose) {
      const theirs = nameTokens(entry.name);
      if (!theirs.includes(head))
        continue;
      if (generic && !theirs.some((t) => t !== head && !GENERIC_HEAD.has(t) && words.includes(t)))
        continue;
    }
    seen.add(key);
    out.push({ name: entry.name, file: index.vocab.files[entry.files[0] ?? -1] ?? "" });
    if (out.length >= 3)
      break;
  }
  return out;
}
function lookPath(index, phrase) {
  const path = phrase.replace(/^\.\//, "").replace(/\\/g, "/");
  if (!/[/.]/.test(path))
    return [];
  if (index.paths.has(path))
    return [path];
  if (path.endsWith("/")) {
    const dir = index.vocab.files.find((file) => file.startsWith(path) || file.includes(`/${path}`));
    return dir ? [dir.slice(0, dir.indexOf(path) + path.length - 1)] : [];
  }
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  return (index.byBase.get(base) ?? []).map((i) => index.vocab.files[i]).filter((file) => !path.includes("/") || file.toLowerCase().endsWith(path.toLowerCase()));
}
function definedIn(index, entries, phrase) {
  const exact = entries.filter((i) => index.vocab.entries[i].name === phrase);
  const pool = exact.length ? exact : entries;
  const best = Math.min(...pool.map((i) => WHERE_RANK[index.vocab.entries[i].kind]));
  const files = pool.filter((i) => WHERE_RANK[index.vocab.entries[i].kind] === best).flatMap((i) => index.vocab.entries[i].files.map((f) => index.vocab.files[f]));
  return [...new Set(files)];
}
var MOST_PLACES = 4;
var TESTISH = /(?:^|\/)(?:tests?|specs?|__tests__|__mocks__|mocks?|fixtures?|examples?|e2e|stories)(?:\/|$)|\.(?:test|spec|stories|e2e)\.[a-z]+$/i;
var TALKS_TESTS = /\b(?:tests?|specs?|fixtures?|mocks?|examples?|stories)\b/i;
function settle(mention, files, elsewhere, text) {
  const narrow = (from, keep) => {
    const kept = from.filter(keep);
    return kept.length ? kept : from;
  };
  let left = TALKS_TESTS.test(text) ? files : narrow(files, (file) => !TESTISH.test(file));
  left = narrow(left, (file) => elsewhere.has(file));
  const parts = (file) => new Set(file.split("/").flatMap((part) => nameTokens(part.replace(/\.[^.]+$/, ""))));
  const shared = left.map(parts).reduce((a, b) => new Set([...a].filter((t) => b.has(t))));
  const own = new Set(nameTokens(mention.phrase));
  const words = new Set(nameTokens(text).filter((t) => !shared.has(t) && !own.has(t) && !VAGUE.has(t) && !COMMON.has(t)));
  left = narrow(left, (file) => [...parts(file)].some((t) => words.has(t)));
  if (left.length === 1) {
    mention.files = [left[0], ...mention.files.filter((file) => file !== left[0])].slice(0, 2);
    return;
  }
  left.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  mention.files = left.slice(0, 2);
  mention.places = left.length <= MOST_PLACES ? left : [];
}
var NAMED_HERE = /\b(?:named|called|new|create|creating|add|adding|introduce|introducing)\s+(?:(?:a|an|the)\s+)?(?:new\s+)?[`'"\u2018\u201C]?$/i;
var RENAMED_TO = /\b(?:rename|renamed|renaming|change|changed|changing|move|moved|moving|turn|turned|convert|converted)\b[^.!?\n]{0,60}?\b(?:to|into|as)\s+(?:(?:a|an|the)\s+)?[`'"\u2018\u201C]?$/i;
var introduced = (before) => NAMED_HERE.test(before) || RENAMED_TO.test(before);
function ground(text, index) {
  if (!index || !text.trim())
    return [];
  const out = [];
  const seen = new Set;
  const spread = new Map;
  for (const c of candidates(text)) {
    const key = nameKey(c.phrase);
    if (key.length < 2 || seen.has(key))
      continue;
    if (c.strength === "code" || c.strength === "prose") {
      const files = lookPath(index, c.phrase);
      if (files.length) {
        seen.add(key);
        const mention = { phrase: c.phrase, start: c.start, end: c.end, status: "found", match: c.phrase, kind: "path", as: c.strength === "code" ? "code" : "word", files: files.slice(0, 2), near: [] };
        out.push(mention);
        if (c.strength === "code" && files.length > 1)
          spread.set(mention, files);
        continue;
      }
    }
    const hits = index.byKey.get(key) ?? [];
    const single = !/\s/.test(c.phrase.trim());
    const usable = c.strength === "word" ? hits.filter((i) => index.vocab.entries[i].kind === "symbol" && /^[A-Z][a-z]/.test(index.vocab.entries[i].name)) : (c.strength === "proper" || c.strength === "quoted") && single ? hits.filter((i) => !index.vocab.entries[i].stem) : hits;
    const as = c.strength === "code" || c.strength === "ident" ? "code" : c.strength === "word" || c.strength === "prose" ? "word" : "name";
    if (usable.length) {
      seen.add(key);
      const { match, kind, files } = where(index, usable, c.phrase);
      const mention = { phrase: c.phrase, start: c.start, end: c.end, status: "found", match, kind, as, files, near: [] };
      out.push(mention);
      const all = as === "code" ? definedIn(index, usable, c.phrase) : [];
      if (all.length > 1)
        spread.set(mention, all);
      continue;
    }
    const multi = c.phrase.trim().split(/\s+/).length >= 2;
    if (c.strength === "prose")
      continue;
    if (introduced(text.slice(Math.max(0, c.start - 90), c.start)))
      continue;
    if (c.strength === "proper" && BRANDS.has(nameTokens(c.phrase)[0] ?? ""))
      continue;
    const near = c.strength === "word" ? [] : nearest(index, c.phrase, c.strength === "proper" || c.strength === "quoted");
    const names = c.strength === "code" || c.strength === "ident" || c.strength === "quoted" && /\p{Lu}/u.test(c.phrase) || c.strength === "proper" && multi && near.length > 0;
    if (!names)
      continue;
    seen.add(key);
    out.push({ phrase: c.phrase, start: c.start, end: c.end, status: "missing", as, files: [], near });
  }
  const elsewhere = new Set(out.filter((m) => m.status === "found" && !spread.has(m) && (m.as === "code" || m.files.length === 1)).flatMap((m) => m.files.slice(0, 1)));
  for (const [mention, files] of spread)
    settle(mention, files, elsewhere, text);
  return out;
}
var FOLDER_STOP = new Set(`this that with from have will your what when them they then than into just only also
some more most very much make need want even each able main work part deep deeply level depth give idea meant
focus example these those there their should would could must nothing happen something takes seeing going
through about after before because where which while being does done other another every thing things find
know like look looks really still sure time times used using well were here mean means note please`.split(/\s+/));
function stem(word) {
  let w = word;
  if (w.length > 5 && w.endsWith("ing")) {
    w = w.slice(0, -3);
    if (/([^aeiou])\1$/.test(w))
      w = w.slice(0, -1);
  } else if (w.length > 4 && w.endsWith("ies"))
    w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(s|x|ch|sh)es$/.test(w))
    w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss"))
    w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("ed"))
    w = w.slice(0, -2);
  return w;
}
var folderCache = new WeakMap;
function folders(index) {
  let found = folderCache.get(index);
  if (found)
    return found;
  found = new Map;
  for (const path of index.vocab.files) {
    const at = path.lastIndexOf("/");
    if (at < 1 || !SOURCE_EXT.test(path))
      continue;
    const dir = path.slice(0, at);
    const list = found.get(dir);
    if (list)
      list.push(path.slice(at + 1));
    else
      found.set(dir, [path.slice(at + 1)]);
  }
  folderCache.set(index, found);
  return found;
}
function relatedFolders(text, index, most = 4) {
  const own = new Set(index.vocab.project ? [nameKey(index.vocab.project), ...nameTokens(index.vocab.project)] : []);
  const stems = new Set;
  for (const word of text.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    if (FOLDER_STOP.has(word) || own.has(word))
      continue;
    const s = stem(word);
    if (s.length >= 3 && !FOLDER_STOP.has(s) && !own.has(s))
      stems.add(s);
  }
  if (!stems.size)
    return [];
  const all = folders(index);
  const matches = (base, s, tokens) => tokens.has(s) || base.endsWith(s) && base.length - s.length >= 2 || base.startsWith(s) && base.length - s.length <= 3;
  for (const s of [...stems]) {
    let hits = 0;
    for (const dir of all.keys()) {
      const base = dir.slice(dir.lastIndexOf("/") + 1).toLowerCase();
      if (matches(base, s, new Set([base, stem(base), ...nameTokens(base)])))
        hits++;
    }
    if (hits >= 4)
      stems.delete(s);
  }
  if (!stems.size)
    return [];
  const scored = [];
  for (const [dir, files] of all) {
    if (files.length < 2)
      continue;
    const base = dir.slice(dir.lastIndexOf("/") + 1).toLowerCase();
    const tokens = new Set([base, stem(base), ...nameTokens(base)]);
    let score = 0;
    for (const s of stems)
      if (matches(base, s, tokens))
        score++;
    if (score)
      scored.push({ dir, files: files.slice(0, 5), score });
  }
  return scored.sort((a, b) => b.score - a.score || b.files.length - a.files.length || a.dir.length - b.dir.length).slice(0, most).map(({ dir, files }) => ({ dir, files }));
}
var SOURCE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|rb|php|scala|lua|gd|ex|exs|clj|hs|ml|dart|vue|svelte|astro|sql|proto|graphql|sh)$/i;
var ID = /[A-Za-z_$][A-Za-z0-9_$]*$/;
var SKIP_DIR = /(^|\/)(node_modules|dist|build|out|vendor|\.git|target|coverage|__pycache__|\.next|\.venv|venv)(\/|$)/;
function buildVocabulary(input, limit = 60000) {
  const files = input.files.filter((path) => path && !SKIP_DIR.test(path));
  const fileIndex = new Map(files.map((path, i) => [path, i]));
  const entries = new Map;
  const add = (name, kind, path, stem2 = false) => {
    if (name.length < 2 || name.length > 60)
      return;
    const f = fileIndex.get(path);
    if (f === undefined)
      return;
    const id = `${kind}:${name}`;
    let entry = entries.get(id);
    if (!entry) {
      if (entries.size >= limit)
        return;
      entry = { name, kind, files: [], ...stem2 && { stem: true } };
      entries.set(id, entry);
    } else if (!stem2)
      delete entry.stem;
    if (!entry.files.includes(f) && entry.files.length < 12)
      entry.files.push(f);
  };
  for (const line of input.declarations.split(`
`)) {
    const m = /^(.+?):\d+:(.*)$/.exec(line);
    if (!m)
      continue;
    const name = ID.exec(m[2].trim())?.[0];
    if (name)
      add(name, "symbol", m[1]);
  }
  for (const line of input.names.split(`
`)) {
    const m = /^(.+?):\d+:["'`](.+)["'`]$/.exec(line);
    if (m)
      add(m[2].trim(), "name", m[1]);
  }
  const dirs = new Map;
  for (const path of files) {
    const parts = path.split("/");
    const file = parts.at(-1);
    const source = SOURCE_EXT.test(file);
    const stem2 = file.replace(/\.[^.]+$/, "");
    if (stem2 && stem2 !== "index" && source)
      add(stem2, "path", path, true);
    for (let i = 0;i < parts.length - 1; i++) {
      add(parts[i], "path", path);
      if (source) {
        const dir = parts.slice(0, i + 1).join("/");
        dirs.set(dir, (dirs.get(dir) ?? 0) + 1);
      }
    }
  }
  return { files, entries: [...entries.values()], map: repoMap(files, dirs), ...input.project && { project: input.project } };
}
function repoMap(files, dirs, budget = 3200) {
  const leafy = [...dirs.entries()].filter(([dir, n]) => n >= 2 && dir.split("/").length <= 4).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const lines = [];
  let size = 0;
  for (const [dir, n] of leafy) {
    const depth = dir.split("/").length;
    const children = leafy.filter(([other]) => other.startsWith(`${dir}/`) && other.split("/").length === depth + 1);
    if (children.length === 1 && children[0][1] === n)
      continue;
    const own = files.filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/") && SOURCE_EXT.test(path)).map((path) => path.slice(dir.length + 1)).slice(0, 6);
    const line = `${dir}/ (${n})${own.length ? `: ${own.join(", ")}` : ""}`;
    if (size + line.length > budget)
      break;
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join(`
`);
}

// core/project.ts
var LENS_THRESHOLD = 4;
var ML_NAME_LONG = [
  "research",
  "challenge",
  "hackathon",
  "dataset",
  "benchmark",
  "experiment",
  "kaggle",
  "learning",
  "thesis",
  "neural",
  "predict",
  "forecast",
  "classif",
  "regression",
  "toxicity",
  "crowding"
];
var ML_NAME_SHORT = new Set([
  "ml",
  "ai",
  "mlp",
  "cnn",
  "rnn",
  "nlp",
  "llm",
  "data",
  "lab",
  "stats",
  "paper",
  "study",
  "model",
  "models",
  "quant",
  "cv",
  "rl"
]);
var COMPETE = ["challenge", "hackathon", "kaggle", "competition", "leaderboard", "contest"];
var STUDY = ["research", "thesis", "paper", "study", "lab", "phd", "experiment"];
var ML_LIBS = new Set([
  "torch",
  "tensorflow",
  "keras",
  "jax",
  "flax",
  "sklearn",
  "scikit-learn",
  "xgboost",
  "lightgbm",
  "catboost",
  "statsmodels",
  "transformers",
  "datasets",
  "optuna",
  "pytorch_lightning",
  "lightning",
  "mlflow",
  "wandb",
  "tfjs",
  "onnxruntime",
  "pymc",
  "sktime",
  "prophet",
  "timm",
  "accelerate",
  "peft"
]);
var DATA_LIBS = new Set(["pandas", "numpy", "scipy", "polars", "matplotlib", "seaborn", "plotly", "pyarrow"]);
var SYSTEM_LIBS = new Set([
  "kafka",
  "kafkajs",
  "redis",
  "ioredis",
  "celery",
  "pika",
  "amqplib",
  "grpc",
  "grpcio",
  "bullmq",
  "sqlalchemy",
  "prisma",
  "typeorm",
  "nats",
  "boto3",
  "elasticsearch",
  "mongoose",
  "pymongo",
  "psycopg2",
  "pg",
  "fastapi",
  "express",
  "nestjs",
  "django",
  "flask",
  "gunicorn",
  "uvicorn",
  "temporalio",
  "aiokafka",
  "confluent_kafka"
]);
var SYSTEM_NAME = new Set(["api", "service", "services", "backend", "server", "platform", "infra", "gateway", "microservice", "microservices"]);
var count = (files, test) => files.filter((path) => test.test(path)).length;
function detectLenses(vocab, prefer = []) {
  const threshold = (profile) => prefer.includes(profile) ? LENS_THRESHOLD / 2 : LENS_THRESHOLD;
  const files = vocab.files;
  const name = (vocab.project ?? "").toLowerCase();
  const tokens = new Set(name.split(/[^a-z0-9]+/).filter(Boolean));
  const libs = vocab.libs ?? {};
  const used = (set) => Object.keys(libs).filter((lib) => set.has(lib)).sort((a, b) => (libs[b] ?? 0) - (libs[a] ?? 0));
  const out = [];
  {
    let score = 0;
    const reasons = [];
    const named = [...ML_NAME_LONG.filter((word) => name.includes(word)), ...[...tokens].filter((token) => ML_NAME_SHORT.has(token))];
    if (named.length) {
      score += Math.min(4, named.length * 2);
      reasons.push(`the folder name (${vocab.project})`);
    }
    const notebooks = count(files, /\.ipynb$/i);
    if (notebooks) {
      score += 2;
      reasons.push(`${notebooks} notebook${notebooks === 1 ? "" : "s"}`);
    }
    const data = count(files, /\.(?:csv|tsv|parquet|feather|arrow|h5|hdf5|npz|npy|pkl|pickle)$/i);
    if (data >= 3) {
      score += 2;
      reasons.push(`${data} data files`);
    }
    if (count(files, /\.(?:pt|pth|ckpt|safetensors|onnx|joblib|keras)$/i)) {
      score += 2;
      reasons.push("saved model weights");
    }
    const split = files.some((path) => /(^|[/_-])train[^/]*\.(?:csv|parquet|jsonl?)$/i.test(path)) && files.some((path) => /(^|[/_-])test[^/]*\.(?:csv|parquet|jsonl?)$/i.test(path));
    if (split) {
      score += 2;
      reasons.push("train and test files");
    }
    const submission = files.some((path) => /(^|\/)submission[^/]*$/i.test(path));
    if (submission) {
      score += 2;
      reasons.push("a submission file");
    }
    const folders2 = new Set(files.map((path) => path.split("/")[0].toLowerCase()));
    const dirs = ["data", "notebooks", "experiments", "results", "models", "benchmarks", "runs", "research", "paper"].filter((dir) => folders2.has(dir));
    if (dirs.length) {
      score += Math.min(3, dirs.length);
      reasons.push(`${dirs.map((dir) => `${dir}/`).join(", ")}`);
    }
    const ml = used(ML_LIBS);
    if (ml.length) {
      score += 3;
      reasons.push(ml.slice(0, 3).join(", "));
    } else if (used(DATA_LIBS).length >= 2) {
      score += 1;
      reasons.push(used(DATA_LIBS).slice(0, 2).join(", "));
    }
    if (score >= threshold("ml-research")) {
      const rigor = COMPETE.some((word) => name.includes(word)) ? "compete" : STUDY.some((word) => name.includes(word)) ? "study" : submission && split ? "compete" : folders2.has("paper") || folders2.has("research") || count(files, /\.tex$/i) > 0 ? "study" : "build";
      out.push({ profile: "ml-research", rigor, score, reasons });
    }
  }
  {
    let score = 0;
    const reasons = [];
    const deploy = [
      [/(^|\/)Dockerfile[^/]*$/, "a Dockerfile"],
      [/(^|\/)(docker-)?compose[^/]*\.ya?ml$/i, "a compose file"],
      [/\.tf$/, "Terraform"],
      [/(^|\/)(k8s|kubernetes|helm|charts)\//i, "Kubernetes manifests"],
      [/\.proto$/, "protobuf schemas"],
      [/(^|\/)openapi[^/]*\.(ya?ml|json)$/i, "an OpenAPI spec"],
      [/(^|\/)migrations\//i, "database migrations"]
    ];
    for (const [test, label] of deploy) {
      if (files.some((path) => test.test(path))) {
        score += 2;
        reasons.push(label);
      }
    }
    const services = used(SYSTEM_LIBS);
    if (services.length) {
      score += Math.min(3, services.length + 1);
      reasons.push(services.slice(0, 3).join(", "));
    }
    if ([...tokens].some((token) => SYSTEM_NAME.has(token))) {
      score += 1;
      reasons.push(`the folder name (${vocab.project})`);
    }
    if (score >= threshold("system-design"))
      out.push({ profile: "system-design", rigor: "build", score, reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}
function countLibraries(lines) {
  const libs = {};
  for (const raw of lines.split(`
`)) {
    const line = raw.trim();
    let name;
    let m;
    if (m = /^"?(?:import|from)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line))
      name = m[1];
    else if (m = /^(?:from\s+|require\()['"]((?:@[\w.-]+\/)?[\w.-]+)/.exec(line))
      name = m[1];
    else if (m = /^"((?:@[\w.-]+\/)?[\w.-]+)"\s*:/.exec(line))
      name = m[1];
    else if (m = /^(?:-\s+)?"?([A-Za-z][A-Za-z0-9_.-]*)\s*(?:[=<>~!\[;"]|$)/.exec(line))
      name = m[1];
    if (!name || name.startsWith("."))
      continue;
    const key = name.toLowerCase().replace(/^@[\w.-]+\//, (scope) => scope === "@tensorflow/" ? "" : scope).replace(/^@nestjs\/.*$/, "nestjs").replace(/^@prisma\/.*$/, "prisma").replace(/^@grpc\/.*$/, "grpc").replace(/^tfjs.*$/, "tfjs");
    libs[key] = (libs[key] ?? 0) + 1;
  }
  return libs;
}

// repo-index.ts
var SOURCES = [
  "*.ts",
  "*.tsx",
  "*.js",
  "*.jsx",
  "*.mjs",
  "*.cjs",
  "*.py",
  "*.rs",
  "*.go",
  "*.java",
  "*.kt",
  "*.swift",
  "*.c",
  "*.h",
  "*.cc",
  "*.cpp",
  "*.hpp",
  "*.cs",
  "*.rb",
  "*.php",
  "*.lua",
  "*.gd",
  "*.vue",
  "*.svelte",
  "*.scala",
  "*.dart"
];
var EXCLUDE = [":!**/node_modules/**", ":!**/dist/**", ":!**/build/**", ":!**/vendor/**", ":!**/*.min.js"];
var RG_EXCLUDE = ["!**/node_modules/**", "!**/dist/**", "!**/build/**", "!**/vendor/**", "!**/*.min.js", "!**/target/**", "!**/.venv/**"];
var DECLARATIONS = [
  "^(export[[:space:]]+)?(default[[:space:]]+)?(declare[[:space:]]+)?(abstract[[:space:]]+)?(async[[:space:]]+)?" + "(pub(\\([a-z]+\\))?[[:space:]]+)?(class|interface|type|enum|function|const|let|var|def|fn|struct|trait|func|module|object|protocol)" + "[[:space:]]+[A-Za-z_$][A-Za-z0-9_$]*",
  "^[[:space:]]*((public|private|internal|protected|static|sealed|abstract|partial|final|open|data)[[:space:]]+)*" + "(class|interface|struct|enum|record)[[:space:]]+[A-Za-z_][A-Za-z0-9_]*"
];
var NAMES = "[\"'`][A-Z][A-Za-z0-9]+([ -][A-Za-z0-9]+){0,4}[\"'`]";
var IMPORTS = [
  "^(import|from)[[:space:]]+[A-Za-z_][A-Za-z0-9_]*",
  '"(import|from) [A-Za-z_][A-Za-z0-9_]*',
  `(from[[:space:]]+|require\\()['"][@A-Za-z0-9_./-]+['"]`
];
var IMPORT_FILES = ["*.py", "*.ipynb", "*.ts", "*.tsx", "*.js", "*.jsx", "*.mjs", "*.cjs"];
var DECLARED = [
  "^[A-Za-z][A-Za-z0-9_.-]*",
  '^[[:space:]]*"[A-Za-z][A-Za-z0-9_.-]*',
  "^[[:space:]]*-[[:space:]]+[A-Za-z][A-Za-z0-9_.-]*",
  '"@?[a-z0-9][a-z0-9._/-]*"[[:space:]]*:[[:space:]]*"[~^]?[0-9]'
];
var DECLARED_FILES = ["requirements*.txt", "*/requirements*.txt", "pyproject.toml", "package.json", "environment.yml"];
function run(argv, cwd) {
  return new Promise((resolve) => {
    execFile(argv[0], argv.slice(1), { cwd, timeout: 20000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      const code = error ? typeof error.code === "number" ? error.code : -1 : 0;
      resolve({ exitCode: code, stdout: String(stdout ?? "") });
    });
  });
}
function tooBroad(root) {
  const norm = (path) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const at = norm(root);
  return /^(?:[a-z]:)?$/.test(at) || at === norm(homedir());
}
async function collectVocabulary(root) {
  if (tooBroad(root))
    return null;
  const vocab = await fromGit(root) ?? await fromRipgrep(root);
  const project = root.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  return vocab && project ? { ...vocab, project } : vocab;
}
async function fromGit(root) {
  const git = (args) => run(["git", "-C", root, ...args], root);
  const listed = await git(["ls-files", "--cached", "--others", "--exclude-standard"]);
  if (listed.exitCode !== 0)
    return null;
  const files = listed.stdout.split(/\r?\n/).filter(Boolean).slice(0, 80000);
  if (!files.length)
    return null;
  const grep = (patterns, most) => git(["grep", "--untracked", "-I", "-n", "-o", `--max-count=${most}`, "-E", ...patterns.flatMap((p) => ["-e", p]), "--", ...SOURCES, ...EXCLUDE]).then((r) => r.stdout);
  const quiet = (patterns, paths) => git(["grep", "--untracked", "-h", "-I", "-o", "--max-count=60", "-E", ...patterns.flatMap((p) => ["-e", p]), "--", ...paths, ...EXCLUDE]).then((r) => r.stdout);
  const [declarations, names, imports, declared] = await Promise.all([
    grep(DECLARATIONS, 200),
    grep([NAMES], 100),
    quiet(IMPORTS, IMPORT_FILES),
    quiet(DECLARED, DECLARED_FILES)
  ]);
  return { ...buildVocabulary({ files, declarations, names }), libs: countLibraries(`${imports}
${declared}`) };
}
async function fromRipgrep(root) {
  const globs = [...SOURCES.flatMap((glob) => ["-g", glob]), ...RG_EXCLUDE.flatMap((glob) => ["-g", glob])];
  const rg = (args) => run(["rg", "--no-require-git", "--no-messages", ...args, "."], root);
  const listed = await rg(["--files", "--max-depth", "12", ...RG_EXCLUDE.flatMap((glob) => ["-g", glob])]);
  if (listed.exitCode !== 0)
    return null;
  const files = listed.stdout.split(/\r?\n/).filter(Boolean).map((path) => path.replace(/^\.\//, "")).slice(0, 80000);
  if (!files.length)
    return null;
  const grep = (patterns, most) => rg(["--with-filename", "-n", "-o", "--no-heading", "--max-count", String(most), ...patterns.flatMap((p) => ["-e", p]), ...globs]).then((r) => r.stdout.replace(/^\.\//gm, ""));
  const quiet = (patterns, paths) => rg([
    "--no-filename",
    "-o",
    "--max-count",
    "60",
    ...patterns.flatMap((p) => ["-e", p]),
    ...paths.flatMap((glob) => ["-g", glob]),
    ...RG_EXCLUDE.flatMap((glob) => ["-g", glob])
  ]).then((r) => r.stdout);
  const [declarations, names, imports, declared] = await Promise.all([
    grep(DECLARATIONS, 200),
    grep([NAMES], 100),
    quiet(IMPORTS, IMPORT_FILES),
    quiet(DECLARED, DECLARED_FILES)
  ]);
  return { ...buildVocabulary({ files, declarations, names }), libs: countLibraries(`${imports}
${declared}`) };
}

// names-worker.ts
var index = null;
parentPort?.on("message", async (message) => {
  if (message.type === "index") {
    try {
      const vocab = await collectVocabulary(message.root);
      index = vocab ? indexVocabulary(vocab) : null;
      parentPort?.postMessage({ type: "index", version: message.version, map: vocab?.map ?? "", lenses: vocab ? detectLenses(vocab, []) : [] });
    } catch {
      index = null;
      parentPort?.postMessage({ type: "index", version: message.version, map: "", lenses: [] });
    }
  } else {
    parentPort?.postMessage({
      type: "match",
      version: message.version,
      text: message.text,
      mentions: index ? ground(message.text, index) : [],
      folders: index ? relatedFolders(message.text, index) : []
    });
  }
});
