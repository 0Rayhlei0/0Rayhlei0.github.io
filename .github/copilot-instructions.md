# Blog maintenance playbook (raylei.space)

Hexo 6 + Butterfly personal blog of RayHLei. The owner writes the content (Chinese, sometimes Japanese/English); the agent does the tedious parts: scaffolding, covers, image uploads, checks, publishing. **Do not rewrite the owner's prose unless asked**; when polishing, keep their voice and only fix typos, flow, formatting.

## Repo map
- `source/_posts/<N>-<ASCII_slug>.md` – posts, numbered sequentially (`npm run blog -- next`).
- `tools/blog.js` – helper CLI (run via `npm run blog -- <cmd>`). Generated covers go to `tools/out/`, pasted images to `tools/paste/<post>/` (both gitignored).
- `_config.butterfly.yml` → `category_per_img` is the source of the category banner mapping (mirrored in `CATEGORIES` in `tools/blog.js`; keep both in sync when adding a category).
- `handbook/blog-handbook.html` – the owner's human-facing guide. Update it when the workflow changes.
- Images live in a separate repo `0Rayhlei0/Pics` (local clone at `../Pics`), served via jsDelivr. Layout: `blog_img/` (shared category banners + logo, never move), `posts/<post-stem>/` (one folder per post: `cover.jpg` + `01.png`, `02-readable_name.png` … in order of first appearance), `inbox/` (ad-hoc/PicGo uploads, to be organized), `unused/` (unreferenced files), `legacy-map.json` (old `cover_img/`/`post_img/` path → new path).

## Post conventions (enforced by `npm run blog -- check <N>`)
- front-matter keys in order: `title`, `date`, `tags`, `categories`, `description`, `top_img`, `cover`.
- `title: "[<分类>] <标题>"`; `date: YYYY-MM-DD HH:mm:ss`.
- `tags: [日常学习 | 工作学习, <topic tags…>]`; `categories: <one category>`.
- `description: "[第N篇] <one sentence summary>"`; the body ends with a `[第N篇]` footer line.
- `top_img: https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/blog_img/<banner>.jpg` (older posts use `@latest`; both work for banners).
- `cover: https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/posts/<N>-<slug>/cover.jpg`.
- **All post images use `@main` URLs** and live in the post's own folder. `@latest` only resolves to the last GitHub *release* of Pics (v1.0.35, the old `cover_img/`+`post_img/` layout); don't create new releases (that would break remaining old `@latest` links elsewhere).
- Body skeleton: `# 序言` (or `# 前言`) → `# 正文` with `## 1. …` sections → `# 最后`, then reference links `[n]: url "title"`. Japanese lesson posts use `# 第X课`; CFA posts use `# 概览` / Session / Reading.
- Categories → banner: 博客维护→blog, MS Office→office, 编程算法→algorithm, 英语学习→english, 数据分析→data, 日语学习→japanese, 金融分析→CFA, 信息安全→security.

## Workflows
- **New post**: `npm run blog -- new --title "<标题>" --category <分类> --slug <ASCII_slug> --tags a,b [--kind 工作学习] [--desc "…"] [--cover-text "line1|line2"] [--upload]`. Creates the file with the skeleton and renders the cover (blurred category banner + white rounded title, 1500×1000). Show the cover to the owner before uploading.
- **Cover only**: `npm run blog -- cover <N> [--text "a|b"] [--upload] [--force]`. `|` forces line breaks.
- **Images in the body**: the owner pastes screenshots in VS Code (saved to `tools/paste/<post>/`). Run `npm run blog -- images <N>` to upload them to `Pics/posts/<post>/NN[-name].<ext>` and rewrite links to `@main` CDN URLs. (The PicGo extension, Ctrl+Alt+U, uploads to `inbox/`; follow up with `organize <N>`.)
- **Organize**: `npm run blog -- organize <N|all> [--dry-run]` moves every image a post links (from `inbox/`, `unused/`, old `cover_img/`/`post_img/`, via `legacy-map.json`) into `posts/<post>/`, commits + pushes Pics, and rewrites the post's links (code blocks untouched). Use it when a draft from another device still has old links; `check` warns about such images. Right after a big push jsDelivr may briefly 403 on cold edges; re-run `check --online` after a few minutes.
- **Uploads**: via the local `../Pics` git clone (Git Credential Manager login; no token) if present, else the token in `~/.picgo/config.json` / `GITHUB_TOKEN`. Never print, log or ask for the token in chat; the owner stores/renews it with `npm run blog -- token` (hidden prompt, verifies read+write on Pics, shows expiry) and `token --check` tests it.
- **Before publishing**: `npm run blog -- check <N> --online` must show 0 errors; then `npx hexo clean; npx hexo g; npx hexo s` for a local preview at http://localhost:4000.
- **Publishing** (only after the owner says go): `npx hexo d` (pushes `public/` to `main` of `0Rayhlei0.github.io`), then commit the sources to the `hexo` branch.

## Guardrails
- Ask before: deploying, committing/pushing, overwriting an uploaded image (`--force`), editing older published posts.
- Use a PowerShell `[Console]::OutputEncoding=[Text.Encoding]::UTF8` prefix when printing Chinese output.
- Node is v16: avoid APIs newer than that in `tools/`.
