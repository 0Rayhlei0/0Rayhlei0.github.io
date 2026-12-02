#!/usr/bin/env node
/*
 * Blog helper CLI for this Hexo site.
 *
 *   node tools/blog.js next
 *   node tools/blog.js new    --title <t> --category <c> --slug <s> [--tags a,b] [--kind 日常学习]
 *                             [--desc <text>] [--cover-text "line1|line2"] [--date "YYYY-MM-DD HH:mm:ss"]
 *                             [--no-cover] [--upload]
 *   node tools/blog.js cover  <N> [--text "line1|line2"] [--upload] [--force]
 *   node tools/blog.js images <N> [--dry-run]          upload pasted local images, rewrite links
 *   node tools/blog.js organize <N|all> [--dry-run]    move a post's images into Pics/posts/<post>/, rewrite links
 *   node tools/blog.js upload <file> [--dir inbox|posts/<post>] [--name <remote-name>] [--force]
 *   node tools/blog.js check  [N|all] [--online]
 *   node tools/blog.js token  [--check]                paste + verify the PicGo token (stored in ~/.picgo/config.json)
 *   (uploads use the local ../Pics clone via git if present, else a token; force with --via git|api)
 *   Pics layout: posts/<post>/cover.jpg + 01.png, 02-name.png ...; blog_img/ = shared banners
 *
 * See handbook/blog-handbook.html for the full workflow.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');

const ROOT = path.resolve(__dirname, '..');
const POSTS_DIR = path.join(ROOT, 'source', '_posts');
const OUT_DIR = path.join(__dirname, 'out');
const CACHE_DIR = path.join(__dirname, '.cache');
const FONT_PATH = path.join(__dirname, 'fonts', 'ResourceHanRoundedCN-Regular.ttf');
// Local clone of the Pics repo (sibling folder); used for token-free uploads via git.
const PICS_LOCAL = process.env.PICS_DIR || path.resolve(ROOT, '..', 'Pics');
// VS Code pastes images here (see .vscode/settings.json); `images <N>` uploads and rewrites them.
const PASTE_DIR = path.join(__dirname, 'paste');

const PICS_REPO = '0Rayhlei0/Pics';
const PICS_BRANCH = 'main';
// All post images use @main (works immediately after upload). Only blog_img banners in the theme config use @latest.
const CDN = `https://cdn.jsdelivr.net/gh/${PICS_REPO}@${PICS_BRANCH}`;

// category -> banner name in Pics/blog_img (mirrors category_per_img in _config.butterfly.yml)
const CATEGORIES = {
  '博客维护': 'blog',
  'MS Office': 'office',
  '编程算法': 'algorithm',
  '英语学习': 'english',
  '数据分析': 'data',
  '日语学习': 'japanese',
  '金融分析': 'CFA',
  '信息安全': 'security',
};

const COVER = { width: 1500, height: 1000, blur: 7, fontSize: 104, maxTextWidth: 0.84, quality: 88 };

// ---------------------------------------------------------------- helpers

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--no-')) args[a.slice(5)] = false;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function pad(n) { return String(n).padStart(2, '0'); }

function formatDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function listPosts() {
  return fs.readdirSync(POSTS_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const m = /^(\d+)-/.exec(f);
      return { file: f, num: m ? Number(m[1]) : null, stem: f.replace(/\.md$/, ''), full: path.join(POSTS_DIR, f) };
    })
    .sort((a, b) => (a.num || 0) - (b.num || 0));
}

function findPost(n) {
  const p = listPosts().find((x) => x.num === Number(n));
  if (!p) fail(`post #${n} not found in source/_posts`);
  return p;
}

function nextNumber() {
  const nums = listPosts().map((p) => p.num).filter((n) => n !== null);
  return nums.length ? Math.max(...nums) + 1 : 1;
}

function readFrontMatter(file) {
  const fm = require('hexo-front-matter');
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const data = fm.parse(raw);
  return { raw, data, body: data._content || '' };
}

function stripCategoryPrefix(title) {
  return String(title || '').replace(/^\s*\[[^\]]*\]\s*/, '').trim();
}

function yamlString(s) {
  return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function request(method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers: { 'User-Agent': 'rayhlei-blog-tool', ...headers } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (method === 'GET' || method === 'HEAD')) {
        res.resume();
        return resolve(request(method, new URL(res.headers.location, url).toString(), { headers }));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error(`timeout: ${url}`)));
    if (body) req.write(body);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; results[k] = await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---------------------------------------------------------------- Pics layout
//
// Pics/
//   blog_img/                 site-wide banners and logo (shared, never moved)
//   posts/<post-stem>/        everything one post uses: cover.jpg, 01.png, 02-some_name.png ...
//   inbox/                    landing folder for ad-hoc uploads (PicGo); `organize` moves them into a post
//   unused/                   files no post references
//   legacy-map.json           old path -> new path, for links in drafts written before the reorganisation

const PICS_URL_RE = /https:\/\/(?:cdn|fastly)\.jsdelivr\.net\/gh\/0Rayhlei0\/Pics(?:@[^/\s)"'<>]+)?\/([^\s)"'<>`]+)/g;

function postFolder(stem) { return `posts/${stem}`; }

function decodePath(p) {
  try { return p.split('/').map(decodeURIComponent).join('/'); } catch (e) { return p; }
}

function encodePath(p) { return p.split('/').map(encodeURIComponent).join('/'); }

// Apply fn to the parts of a markdown file that are not fenced code blocks or inline code.
function outsideCode(raw, fn) {
  const re = /^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*\r?$|`[^`\n]*`/gm;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(raw))) {
    out += fn(raw.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fn(raw.slice(last));
}

// Pics paths referenced by a post (outside code), in order of first appearance.
function picsRefs(raw) {
  const refs = [];
  outsideCode(raw, (seg) => {
    for (const m of seg.matchAll(PICS_URL_RE)) refs.push(decodePath(m[1]));
    return seg;
  });
  return [...new Set(refs)];
}

// Keep a readable original name as a suffix (e.g. 03-RNN-unrolled.png); drop pasted/timestamp/hash names.
function meaningfulSuffix(base) {
  const b = base.trim();
  if (/^(image|img|screenshot|snipaste|pasted|clipboard|cover)([-_ ]?\d.*)?$/i.test(b)) return '';
  if (/[0-9a-f]{8,}/i.test(b) || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(b)) return '';
  if (!/[-_]/.test(b) && (b.length < 5 || b !== b.toLowerCase())) return '';
  return `-${b}`;
}

function imageName(num, srcBase, ext) {
  return `${String(num).padStart(2, '0')}${meaningfulSuffix(srcBase)}${ext.toLowerCase()}`;
}

// Highest NN already used in posts/<stem>/ (Pics clone and links in the post).
function maxImageNumber(stem, refs) {
  const nums = [];
  const dir = path.join(PICS_LOCAL, ...postFolder(stem).split('/'));
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) { const m = /^(\d+)/.exec(f); if (m) nums.push(Number(m[1])); }
  for (const r of refs) {
    if (!r.startsWith(`${postFolder(stem)}/`)) continue;
    const m = /^(\d+)/.exec(path.posix.basename(r));
    if (m) nums.push(Number(m[1]));
  }
  return nums.length ? Math.max(...nums) : 0;
}

function readLegacyMap() {
  const f = path.join(PICS_LOCAL, 'legacy-map.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
}

function writeLegacyMap(map) {
  const sorted = Object.fromEntries(Object.keys(map).sort().map((k) => [k, map[k]]));
  fs.writeFileSync(path.join(PICS_LOCAL, 'legacy-map.json'), `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
}

// ---------------------------------------------------------------- cover

function textUnits(s) {
  let u = 0;
  for (const ch of s) u += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch) ? 1 : 0.58;
  return u;
}

// Split a title into 1-3 balanced lines; "|" in the text forces explicit breaks.
function splitLines(text, maxUnits = 11) {
  if (text.includes('|')) return text.split('|').map((s) => s.trim()).filter(Boolean);
  const total = textUnits(text);
  if (total <= maxUnits + 1) return [text];
  const tokens = text.match(/《[^》]*》|\([^)]*\)|（[^）]*）|[A-Za-z0-9.+#&'_-]+|\s+|./gu) || [text];
  const lineCount = Math.min(3, Math.ceil(total / maxUnits));
  const target = total / lineCount;
  const lines = [];
  let cur = '';
  for (const tok of tokens) {
    const withTok = cur + tok;
    if (cur && lines.length < lineCount - 1 &&
        Math.abs(textUnits(withTok) - target) > Math.abs(textUnits(cur) - target) &&
        textUnits(withTok) > target) {
      lines.push(cur.trim());
      cur = tok.trimStart();
    } else cur = withTok;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines;
}

async function getBanner(name) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const local = path.join(CACHE_DIR, `${name}.jpg`);
  if (!fs.existsSync(local)) {
    const res = await request('GET', `${CDN}/blog_img/${name}.jpg`);
    if (res.status !== 200) fail(`could not download banner blog_img/${name}.jpg (HTTP ${res.status})`);
    fs.writeFileSync(local, res.body);
  }
  return local;
}

async function renderCover({ category, lines, outFile }) {
  const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
  if (!fs.existsSync(FONT_PATH)) fail(`font missing: ${FONT_PATH}`);
  GlobalFonts.registerFromPath(FONT_PATH, 'CoverRounded');

  const bannerName = CATEGORIES[category];
  if (!bannerName) fail(`unknown category "${category}". Known: ${Object.keys(CATEGORIES).join(', ')}`);
  const img = await loadImage(fs.readFileSync(await getBanner(bannerName)));

  const { width: W, height: H } = COVER;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // cover-crop to 3:2, oversized slightly so the blur has no dark edges
  const scale = Math.max(W / img.width, H / img.height) * 1.02;
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.filter = `blur(${COVER.blur}px)`;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.filter = 'none';

  let fontSize = COVER.fontSize;
  const setFont = () => { ctx.font = `${fontSize}px CoverRounded`; };
  setFont();
  while (Math.max(...lines.map((l) => ctx.measureText(l).width)) > W * COVER.maxTextWidth && fontSize > 40) {
    fontSize -= 4;
    setFont();
  }
  const lineHeight = fontSize * 1.32;
  const startY = H / 2 - ((lines.length - 1) * lineHeight) / 2;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 2;
  lines.forEach((line, i) => ctx.fillText(line, W / 2, startY + i * lineHeight));

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, await canvas.encode('jpeg', COVER.quality));
  return outFile;
}

// ---------------------------------------------------------------- upload

function readToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  const cfg = PICGO_CONFIG;
  if (!fs.existsSync(cfg)) fail('no GITHUB_TOKEN env var and no ~/.picgo/config.json found');
  const token = JSON.parse(fs.readFileSync(cfg, 'utf8'))?.picBed?.github?.token;
  if (!token) fail('~/.picgo/config.json has no picBed.github.token');
  return token;
}

const PICGO_CONFIG = path.join(os.homedir(), '.picgo', 'config.json');

// Read a line from the terminal without echoing it (for pasting secrets).
function promptHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      let data = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (c) => { data += c; });
      stdin.on('end', () => resolve(data.trim()));
      return;
    }
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write(`${'*'.repeat(Math.min(value.length, 12))}\n`);
          return resolve(value.trim());
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// Verify a token can read and write Pics without creating a commit (writes an unreferenced blob).
async function verifyToken(token) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  const repo = await request('GET', `https://api.github.com/repos/${PICS_REPO}`, { headers });
  if (repo.status === 401) return { ok: false, msg: 'GitHub rejected the token (wrong, revoked or expired).' };
  if (repo.status !== 200) return { ok: false, msg: `cannot see ${PICS_REPO} (HTTP ${repo.status}). Check "Repository access" includes Pics.` };
  const expires = repo.headers['github-authentication-token-expiration'];
  const payload = JSON.stringify({ content: 'blog tool token check', encoding: 'utf-8' });
  const blob = await request('POST', `https://api.github.com/repos/${PICS_REPO}/git/blobs`, {
    headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    body: payload,
  });
  if (blob.status !== 201) return { ok: false, msg: `token can read but not write ${PICS_REPO} (HTTP ${blob.status}). Set Contents to "Read and write".`, expires };
  return { ok: true, expires };
}

// token [--check]: store a GitHub token for PicGo / API uploads in ~/.picgo/config.json and verify it.
async function cmdToken(args) {
  if (!fs.existsSync(PICGO_CONFIG)) fail(`${PICGO_CONFIG} not found`);
  const cfg = JSON.parse(fs.readFileSync(PICGO_CONFIG, 'utf8'));
  let token = cfg?.picBed?.github?.token;
  if (!args.check) {
    token = await promptHidden('Paste the fine-grained token (input hidden), then press Enter: ');
    if (!token) fail('no token entered');
    if (/^ghp_/.test(token)) console.log('WARN  this is a classic token; a fine-grained one (github_pat_...) limited to Pics is safer.');
    else if (!/^github_pat_/.test(token)) fail('that does not look like a GitHub token (expected github_pat_...)');
  } else if (!token) fail('no token stored yet - run "npm run blog -- token"');

  const res = await verifyToken(token);
  if (!res.ok) fail(`${res.msg}${args.check ? '' : ' Nothing was saved.'}`);
  if (!args.check) {
    cfg.picBed.github.token = token;
    fs.writeFileSync(PICGO_CONFIG, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
    console.log(`Saved to ${PICGO_CONFIG}`);
  }
  console.log(`Token OK: can read and write ${PICS_REPO}.${res.expires ? ` Expires ${res.expires}.` : ''}`);
}

function gitExe() {
  // Prefer a modern Git for Windows (ships Git Credential Manager) over older copies on PATH.
  const candidates = [process.env.GIT_EXE, 'F:\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\cmd\\git.exe'];
  return candidates.find((p) => p && fs.existsSync(p)) || 'git';
}

function git(args, cwd) {
  const { spawnSync } = require('child_process');
  const r = spawnSync(gitExe(), args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) fail(`git ${args.join(' ')} failed:\n${(r.stderr || r.stdout || r.error || '').toString().trim()}`);
  return (r.stdout || '').trim();
}

function hasPicsClone() {
  return fs.existsSync(path.join(PICS_LOCAL, '.git'));
}

// Upload via the local Pics clone (git push, login handled by Git Credential Manager).
function uploadViaGit(items, force) {
  git(['pull', '--rebase', '--quiet'], PICS_LOCAL);
  for (const { local, remotePath } of items) {
    const dest = path.join(PICS_LOCAL, ...remotePath.split('/'));
    if (fs.existsSync(dest) && !force) fail(`${remotePath} already exists in ${PICS_REPO}. Re-run with --force to overwrite (CDN cache will be purged).`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(local, dest);
    git(['add', '--', remotePath], PICS_LOCAL);
  }
  if (!git(['status', '--porcelain'], PICS_LOCAL)) return;
  const msg = items.length === 1 ? `Upload ${items[0].remotePath} by blog tool` : `Upload ${items.length} images by blog tool`;
  git(['commit', '--quiet', '-m', msg], PICS_LOCAL);
  git(['push', '--quiet', 'origin', PICS_BRANCH], PICS_LOCAL);
}

// Upload via the GitHub REST API (fine-grained token from GITHUB_TOKEN or ~/.picgo/config.json).
async function uploadViaApi(items, force) {
  const headers = { Authorization: `token ${readToken()}`, Accept: 'application/vnd.github+json' };
  for (const { local, remotePath } of items) {
    const api = `https://api.github.com/repos/${PICS_REPO}/contents/${encodeURI(remotePath)}`;
    const existing = await request('GET', `${api}?ref=${PICS_BRANCH}`, { headers });
    let sha;
    if (existing.status === 200) {
      if (!force) fail(`${remotePath} already exists in ${PICS_REPO}. Re-run with --force to overwrite (CDN cache will be purged).`);
      sha = JSON.parse(existing.body.toString()).sha;
    } else if (existing.status === 401) {
      fail('GitHub token rejected (expired?). Renew it - see handbook section "Token renewal".');
    } else if (existing.status !== 404) {
      fail(`GitHub API check failed (HTTP ${existing.status}): ${existing.body.toString().slice(0, 200)}`);
    }
    const payload = JSON.stringify({
      message: `Upload ${remotePath} by blog tool`,
      content: fs.readFileSync(local).toString('base64'),
      branch: PICS_BRANCH,
      ...(sha ? { sha } : {}),
    });
    const put = await request('PUT', api, {
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      body: payload,
    });
    if (put.status !== 200 && put.status !== 201) fail(`upload failed (HTTP ${put.status}): ${put.body.toString().slice(0, 300)}`);
  }
}

async function waitForCdn(url, purge, method = 'HEAD') {
  if (purge) await request('GET', url.replace('https://cdn.jsdelivr.net/', 'https://purge.jsdelivr.net/'));
  for (let attempt = 1; attempt <= 8; attempt++) {
    const res = await request(method, url).catch(() => ({ status: 0 }));
    if (res.status === 200) return true;
    await sleep(5000);
  }
  return false;
}

// items: [{ local, remotePath }]. Uses the local Pics clone if present, otherwise the API token.
async function uploadFiles(items, { force = false, via } = {}) {
  for (const it of items) if (!fs.existsSync(it.local)) fail(`file not found: ${it.local}`);
  const mode = via || (hasPicsClone() ? 'git' : 'api');
  if (mode === 'git') {
    if (!hasPicsClone()) fail(`no local Pics clone at ${PICS_LOCAL}`);
    uploadViaGit(items, force);
  } else {
    await uploadViaApi(items, force);
  }
  const urls = [];
  for (const { remotePath } of items) {
    const url = `${CDN}/${remotePath}`;
    const ok = await waitForCdn(url, force);
    console.log(ok ? `Uploaded (${mode}) and verified: ${url}` : `WARNING: uploaded (${mode}) but CDN not serving yet: ${url} (retry check in a few minutes)`);
    urls.push(url);
  }
  return urls;
}

async function uploadFile(localFile, { dir = 'inbox', name, force = false, via } = {}) {
  const remotePath = `${dir.replace(/\/+$/, '')}/${name || path.basename(localFile)}`;
  return (await uploadFiles([{ local: localFile, remotePath }], { force, via }))[0];
}

// ---------------------------------------------------------------- commands

async function cmdNew(args) {
  const { title, category, slug } = args;
  if (!title || !category || !slug) fail('new requires --title, --category and --slug');
  if (!CATEGORIES[category]) fail(`unknown category "${category}". Known: ${Object.keys(CATEGORIES).join(', ')}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug)) fail('--slug must be ASCII letters, digits, "_" or "-"');

  const n = nextNumber();
  const stem = `${n}-${slug}`;
  const file = path.join(POSTS_DIR, `${stem}.md`);
  if (fs.existsSync(file)) fail(`${file} already exists`);

  const kind = args.kind || '日常学习';
  const extraTags = typeof args.tags === 'string' ? args.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean) : [];
  const tags = [kind, ...extraTags.filter((t) => t !== kind)];
  const desc = typeof args.desc === 'string' ? args.desc : `本章为${title}的学习笔记。`;
  const date = typeof args.date === 'string' ? args.date : formatDate(new Date());

  const content = [
    '---',
    `title: ${yamlString(`[${category}] ${title}`)}`,
    `date: ${date}`,
    `tags: [${tags.join(', ')}]`,
    `categories: ${category}`,
    `description: ${yamlString(`[第${n}篇] ${desc}`)}`,
    `top_img: ${CDN}/blog_img/${CATEGORIES[category]}.jpg`,
    `cover: ${CDN}/${postFolder(stem)}/cover.jpg`,
    '---',
    '',
    '# 序言',
    '',
    '',
    '',
    '# 正文',
    '',
    '## 1. ',
    '',
    '',
    '',
    '# 最后',
    '',
    '',
    '',
    `[第${n}篇]`,
    '',
  ].join('\n');
  fs.writeFileSync(file, content, 'utf8');
  console.log(`Created post: source/_posts/${stem}.md`);

  if (args.cover !== false) {
    await cmdCover({ _: [String(n)], text: args['cover-text'], upload: args.upload });
  }
}

async function cmdCover(args) {
  const n = args._[0];
  if (!n) fail('cover requires a post number, e.g. "cover 44"');
  const post = findPost(n);
  const { data } = readFrontMatter(post.full);
  const cats = data.categories || data.category;
  const category = Array.isArray(cats) ? cats[0] : cats;
  const text = typeof args.text === 'string' ? args.text : stripCategoryPrefix(data.title);
  const lines = splitLines(text);
  const outFile = path.join(OUT_DIR, `${post.stem}.jpg`);
  await renderCover({ category, lines, outFile });
  const kb = Math.round(fs.statSync(outFile).size / 1024);
  console.log(`Cover generated: tools/out/${post.stem}.jpg (${kb} KB) lines: ${JSON.stringify(lines)}`);
  if (args.upload) await uploadFile(outFile, { dir: postFolder(post.stem), name: 'cover.jpg', force: !!args.force });
}

async function cmdUpload(args) {
  const file = args._[0];
  if (!file) fail('upload requires a local file path');
  await uploadFile(path.resolve(file), { dir: args.dir || 'inbox', name: args.name, force: !!args.force, via: args.via });
}

// Upload every local image referenced by a post to Pics/posts/<stem>/ and rewrite the links to CDN URLs.
async function cmdImages(args) {
  const n = args._[0];
  if (!n) fail('images requires a post number, e.g. "images 44"');
  const post = findPost(n);
  let raw = fs.readFileSync(post.full, 'utf8');
  const re = /(!\[[^\]]*\]\()(<[^>]+>|[^)\s]+)((?:\s+"[^"]*")?\))|(<img\s[^>]*?src=")([^"]+)(")/g;
  const found = new Map();
  let m;
  while ((m = re.exec(raw))) {
    const target = m[2] || m[5];
    const clean = target.replace(/^<|>$/g, '');
    if (/^(https?:)?\/\//i.test(clean) || clean.startsWith('data:')) continue;
    let decoded = clean;
    try { decoded = decodeURI(clean); } catch (e) { /* keep as-is */ }
    const candidates = [path.resolve(path.dirname(post.full), decoded), path.resolve(ROOT, decoded)];
    const local = candidates.find((c) => fs.existsSync(c));
    if (!local) fail(`image not found on disk: ${clean}`);
    found.set(target, local);
  }
  if (!found.size) { console.log(`#${post.num}: no local images to upload.`); return; }

  if (hasPicsClone() && !args['dry-run']) git(['pull', '--rebase', '--quiet'], PICS_LOCAL);
  let next = maxImageNumber(post.stem, picsRefs(raw)) + 1;
  const items = [];
  for (const [target, local] of found) {
    const ext = path.extname(local);
    const name = imageName(next++, path.basename(local, ext), ext);
    items.push({ target, local, remotePath: `${postFolder(post.stem)}/${name}` });
  }
  items.forEach((it) => console.log(`  ${path.relative(ROOT, it.local)}  ->  ${it.remotePath}`));
  if (args['dry-run']) return;

  const urls = await uploadFiles(items, { via: args.via });
  items.forEach((it, i) => { raw = raw.split(`(${it.target}`).join(`(${urls[i]}`).split(`src="${it.target}"`).join(`src="${urls[i]}"`); });
  fs.writeFileSync(post.full, raw, 'utf8');
  for (const it of items) if (it.local.startsWith(PASTE_DIR + path.sep)) fs.unlinkSync(it.local);
  const postPaste = path.join(PASTE_DIR, post.stem);
  if (fs.existsSync(postPaste) && !fs.readdirSync(postPaste).length) fs.rmdirSync(postPaste);
  console.log(`#${post.num}: ${items.length} image link(s) rewritten to CDN URLs.`);
}

// Move the images a post uses into Pics/posts/<stem>/ (cover.<ext>, 01.<ext>, ...) and rewrite its links.
// Handles legacy cover_img/ + post_img/ files, inbox/ uploads and links in drafts from other devices.
async function cmdOrganize(args) {
  const target = args._[0];
  if (!target) fail('organize requires a post number or "all", e.g. "organize 44"');
  if (!hasPicsClone()) fail(`organize needs the local Pics clone at ${PICS_LOCAL}`);
  const dry = !!args['dry-run'];
  if (!dry) git(['pull', '--rebase', '--quiet'], PICS_LOCAL);

  const posts = listPosts();
  const selected = target === 'all' ? posts : [findPost(target)];
  const legacy = readLegacyMap();
  const info = new Map();
  const owners = new Map();
  for (const p of posts) {
    const raw = fs.readFileSync(p.full, 'utf8');
    const refs = picsRefs(raw);
    info.set(p.stem, { raw, refs });
    for (const r of refs) { if (!owners.has(r)) owners.set(r, new Set()); owners.get(r).add(p.stem); }
  }

  const moves = [];
  const claimed = new Set();
  const rewrites = [];
  let warnings = 0;
  for (const post of selected) {
    const { raw, refs } = info.get(post.stem);
    const { data } = readFrontMatter(post.full);
    const coverPath = data.cover ? (String(data.cover).match(/\/Pics(?:@[^/]+)?\/(.+)$/) || [])[1] : null;
    const folder = postFolder(post.stem);
    let next = maxImageNumber(post.stem, refs) + 1;
    const rename = new Map();
    const say = (m) => { console.log(`  WARN ${m}`); warnings++; };
    for (const p of refs) {
      if (p.startsWith('blog_img/') || p.startsWith(`${folder}/`)) continue;
      // Files parked in unused/ are pulled into the post that starts using them; other legacy paths are relinked.
      if (legacy[p] && !legacy[p].startsWith('unused/')) { rename.set(p, legacy[p]); continue; }
      const src = legacy[p] || p;
      if (p.startsWith('posts/')) { say(`#${post.num} links ${p} from another post - left as is`); continue; }
      if (owners.get(p).size > 1) { say(`${p} is shared by ${[...owners.get(p)].join(', ')} - left as is`); continue; }
      if (!fs.existsSync(path.join(PICS_LOCAL, ...src.split('/')))) { say(`#${post.num} links ${p}, which is not in Pics - left as is`); continue; }
      const ext = path.posix.extname(p);
      const name = p === decodePath(coverPath || '') ? `cover${ext.toLowerCase()}` : imageName(next++, path.posix.basename(p, ext), ext);
      const to = `${folder}/${name}`;
      if (claimed.has(to) || fs.existsSync(path.join(PICS_LOCAL, ...to.split('/')))) fail(`${to} already exists in Pics`);
      claimed.add(to);
      rename.set(p, to);
      moves.push({ from: src, to, key: p });
    }
    if (!rename.size) continue;
    console.log(`#${post.num} ${post.stem}`);
    for (const [from, to] of rename) console.log(`  ${from}  ->  ${to}${legacy[from] && !legacy[from].startsWith('unused/') ? '  (already moved, relink only)' : ''}`);
    const updated = outsideCode(raw, (seg) => seg.replace(PICS_URL_RE, (u, p) => {
      const d = decodePath(p);
      return rename.has(d) ? `${CDN}/${encodePath(rename.get(d))}` : u;
    }));
    rewrites.push({ post, updated });
  }
  console.log(`\n${moves.length} file(s) to move, ${rewrites.length} post(s) to rewrite, ${warnings} warning(s)${dry ? ' (dry run, nothing changed)' : ''}`);
  if (dry || !rewrites.length) return;

  if (moves.length) {
    for (const { from, to, key } of moves) {
      fs.mkdirSync(path.join(PICS_LOCAL, ...path.posix.dirname(to).split('/')), { recursive: true });
      git(['mv', '--', from, to], PICS_LOCAL);
      legacy[key] = to;
      if (from !== key) legacy[from] = to;
    }
    writeLegacyMap(legacy);
    git(['add', '--', 'legacy-map.json'], PICS_LOCAL);
    const scope = target === 'all' ? 'all posts' : `post ${selected[0].num}`;
    git(['commit', '--quiet', '-m', `Organize ${moves.length} image(s) of ${scope} into posts/<post>/ by blog tool`], PICS_LOCAL);
    git(['push', '--quiet', 'origin', PICS_BRANCH], PICS_LOCAL);
    console.log(`Pushed ${moves.length} move(s) to ${PICS_REPO}.`);
  }
  for (const { post, updated } of rewrites) fs.writeFileSync(post.full, updated, 'utf8');
  console.log(`Rewrote links in ${rewrites.length} post(s).`);

  const urls = [...new Set(moves.map((m) => `${CDN}/${encodePath(m.to)}`))];
  const bad = (await mapLimit(urls, 2, async (u) => ((await waitForCdn(u, false, 'HEAD')) ? null : u))).filter(Boolean);
  console.log(bad.length ? `WARNING: CDN not serving yet:\n  ${bad.join('\n  ')}` : `CDN verified ${urls.length} new URL(s).`);
}

async function cmdCheck(args) {
  const posts = listPosts();
  const target = args._[0] || String(Math.max(...posts.map((p) => p.num || 0)));
  const selected = target === 'all' ? posts : [findPost(target)];
  let errors = 0;
  let warnings = 0;

  const nums = posts.map((p) => p.num);
  const dupes = nums.filter((v, i) => v !== null && nums.indexOf(v) !== i);
  if (dupes.length) { console.log(`ERROR  duplicate post numbers: ${[...new Set(dupes)].join(', ')}`); errors++; }

  for (const post of selected) {
    const issues = [];
    const err = (m) => issues.push(['ERROR', m]);
    const warn = (m) => issues.push(['WARN ', m]);
    if (!/^\d+-[A-Za-z0-9_-]+\.md$/.test(post.file)) err('filename should be "<N>-<ASCII_slug>.md"');

    const { data, body } = readFrontMatter(post.full);
    // Hexo accepts singular aliases; older posts use them.
    if (data.categories === undefined) data.categories = data.category;
    if (data.tags === undefined) data.tags = data.tag;
    for (const key of ['title', 'date', 'tags', 'categories', 'description', 'top_img', 'cover']) {
      if (data[key] === undefined || data[key] === null || data[key] === '') err(`front-matter "${key}" is missing/empty`);
    }
    const category = Array.isArray(data.categories) ? data.categories[0] : data.categories;
    if (category && !CATEGORIES[category]) warn(`category "${category}" has no banner mapping`);
    if (data.title && category && !String(data.title).startsWith(`[${category}]`)) warn(`title should start with "[${category}]"`);
    if (data.description && !String(data.description).startsWith(`[第${post.num}篇]`)) err(`description should start with "[第${post.num}篇]"`);
    if (!body.includes(`[第${post.num}篇]`)) warn(`body is missing the "[第${post.num}篇]" footer`);
    if (data.top_img && CATEGORIES[category] && !String(data.top_img).endsWith(`/blog_img/${CATEGORIES[category]}.jpg`)) {
      warn(`top_img should be blog_img/${CATEGORIES[category]}.jpg for category ${category}`);
    }
    if (data.cover) {
      const cover = String(data.cover);
      const legacyCover = /\/cover_img\/([^/]+)$/.exec(cover);
      if (legacyCover) {
        const coverName = legacyCover[1].replace(/\.[^.]+$/, '');
        if (!coverName.startsWith(`${post.num}-`)) err(`cover "${legacyCover[1]}" belongs to another post`);
        else warn(`cover is in the old cover_img/ folder - run "organize ${post.num}"`);
      } else if (!/\/blog_img\//.test(cover) && !new RegExp(`/${postFolder(post.stem)}/cover\\.(jpe?g|png|webp)$`).test(cover)) {
        err(`cover should be ${postFolder(post.stem)}/cover.jpg`);
      }
    }
    if (/\]\((?!https?:\/\/)[^)]+\.(png|jpe?g|gif|webp)\)/i.test(body)) err('body has local image paths - upload them first');
    const stray = picsRefs(body).filter((p) => !p.startsWith('blog_img/') && !p.startsWith('posts/'));
    if (stray.length) warn(`${stray.length} image(s) outside posts/${post.stem}/ (e.g. ${stray[0]}) - run "organize ${post.num}"`);

    if (args.online) {
      const prose = body.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
      const urls = [...new Set([data.top_img, data.cover, ...(prose.match(/https:\/\/cdn\.jsdelivr\.net\/[^\s)"'<>]+/g) || [])].filter(Boolean).map(String))];
      const probe = async (url) => {
        let res;
        for (let attempt = 0; attempt < 3; attempt++) {
          res = await request('HEAD', url).catch((e) => ({ status: e.message }));
          if (res.status === 200) break;
          await sleep(3000);
        }
        return [url, res];
      };
      const results = await mapLimit(urls, 2, probe);
      for (const [url, res] of results) if (res.status !== 200) err(`image not reachable (HTTP ${res.status}): ${url}`);
    }

    errors += issues.filter((i) => i[0] === 'ERROR').length;
    warnings += issues.filter((i) => i[0] !== 'ERROR').length;
    if (issues.length || selected.length === 1) {
      console.log(`\n#${post.num} ${post.file}${issues.length ? '' : '  OK'}`);
      issues.forEach(([lvl, m]) => console.log(`  ${lvl} ${m}`));
    }
  }
  console.log(`\nChecked ${selected.length} post(s): ${errors} error(s), ${warnings} warning(s)${args.online ? '' : ' (add --online to test image URLs)'}`);
  if (errors) process.exitCode = 1;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._.shift();
  switch (cmd) {
    case 'next': console.log(nextNumber()); break;
    case 'new': await cmdNew(args); break;
    case 'cover': await cmdCover(args); break;
    case 'upload': await cmdUpload(args); break;
    case 'images': await cmdImages(args); break;
    case 'organize': await cmdOrganize(args); break;
    case 'token': await cmdToken(args); break;
    case 'check': await cmdCheck(args); break;
    default:
      console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].split('\n').slice(2).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
      if (cmd) process.exitCode = 1;
  }
}

if (require.main === module) main().catch((e) => fail(e.stack || e.message));

module.exports = { splitLines, nextNumber, CATEGORIES, CDN };
