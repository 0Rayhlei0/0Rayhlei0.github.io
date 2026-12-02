---
title: "[博客维护] 和AI Agent一起重构博客工作流"
date: 2026-12-02 01:20:40
tags: [日常学习, Hexo, GitHub, AI Agent]
categories: 博客维护
description: "[第44篇] 本篇记录了我把博客的琐碎维护工作交给AI Agent的过程，以及搭建这套新工作流时用到的技术知识。"
top_img: https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/blog_img/blog.jpg
cover: https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/posts/44-AI_agent_blog_workflow/cover.jpg
---

# 序言

距离上一篇正式发布的博文已经过去了两年多，中间其实一直有在写（比如那篇还没写完的LinuxOS复习笔记），但每次想发一篇新文章，真正让我犹豫的往往不是内容本身，而是内容之外的那一堆`琐事`：复制上一篇的front-matter然后逐个改字段、打开图片编辑器给封面加模糊和标题、在Typora里拖图片上传、检查链接有没有挂……最离谱的是我在整理第43篇的时候才发现，它的`description`和`cover`都还是从第42篇复制过来没改的。

既然现在AI Agent已经这么能干了，我就干脆把这些重复劳动交给了它（我用的是VS Code里的`GitHub Copilot`），我自己只负责写内容和学东西。这篇文章就记录一下这次重构博客工作流的过程，以及搭建过程中用到的一些技术知识，顺便也作为新流程跑通的第一篇文章。

> 说明：这篇文章本身也是在新流程下完成的，正文由Agent根据我们整个搭建过程的对话起草，封面、图片上传、检查和部署也都是它一手包办的，可以算是对这套流程的一次完整验收。

# 正文

## 1. 新工作流概览

先放结论，整个发布流程被拆成了6步，按`我`、`Agent`、`一起`三种角色分工：

![新工作流概览](https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/posts/44-AI_agent_blog_workflow/01.png)

| 步骤 | 谁来做 | 做什么 |
| --- | --- | --- |
| 1. 构思 | 我 | 定标题、分类和英文slug |
| 2. 搭骨架 | Agent | 按规范生成md文件、front-matter、章节骨架和封面图 |
| 3. 写作 | 我（Agent可帮忙润色） | 在VS Code中写作，截图直接`Ctrl+V`粘贴 |
| 4. 传图 | Agent | 把粘贴的本地图片上传到图床并替换成CDN链接 |
| 5. 检查预览 | 一起 | 规范检查 + 图片链接在线检查 + 本地预览 |
| 6. 发布 | 一起 | 我说"发布"之后才会`hexo d`并备份源文件 |

每一步我只需要在Copilot的对话框里说一句话，比如"新建一篇文章，标题是xxx，分类是编程算法"，或者"把第45篇的图片传上去"，剩下的事情都由它调用工具完成。为了防止自己以后忘记怎么用，我还让它做了一份图文并茂的[使用手册][1]，平时开着放在浏览器的一个标签页里就行：

![手册中的分步说明](https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/posts/44-AI_agent_blog_workflow/02.png)

下面就按搭建的顺序记录一下各个部分背后的技术细节。

## 2. 把博客规范"代码化"

### 2.1 梳理已有的写作规范

我的博客从第1篇开始其实一直有一套不成文的规范，只是一直存在我自己脑子里。Agent做的第一件事就是通读了全部43篇文章，把这些规范总结了出来：

- 文件名为`序号-英文slug.md`，例如`27-Blogging_on_multiple_devices.md`。
- 标题以`[分类]`开头，`tags`里一定包含`日常学习`或`工作学习`。
- `description`以`[第N篇]`开头，正文最后一行也是`[第N篇]`。
- 正文结构是`序言/前言 → 正文 → 最后 → 参考链接`。
- `top_img`按分类对应`_config.butterfly.yml`里`category_per_img`设置的横幅图，`cover`则是`Pics`仓库中`posts/<文件名>/`文件夹下的`cover.jpg`（见下文4.3节）。

### 2.2 给Agent写一份"工作手册"

规范总结出来之后，需要让Agent每次对话都能记住它们。VS Code中的Copilot支持在仓库里放一个`.github/copilot-instructions.md`文件（见[官方文档][4]），这个文件的内容会在每次对话时自动加入上下文，相当于是写给Agent的员工手册。里面写的就是上面这些规范、工具的用法和几条"红线"，比如：

```markdown
## Guardrails
- Ask before: deploying, committing/pushing, overwriting an uploaded image (`--force`), editing older published posts.
```

这样即使换了一个新的对话，Agent也知道没有我的同意不能擅自发布或者改动旧文章。

### 2.3 规范检查工具

光有文档还不够，所以又写了一个命令行工具`tools/blog.js`，其中的`check`命令会逐篇检查上面的规范，加上`--online`参数还会实际请求文章里的每一个图片链接，确认它们都能正常访问：

```bash
npm run blog -- check all
npm run blog -- check 44 --online
```

第一次对全部文章跑检查的时候还发现了不少历史问题，比如第43篇复制过来的`description`和`cover`、几篇文章缺少结尾的`[第N篇]`。还有一个有意思的发现是早期几篇文章用的是单数的`category:`和`tag:`，一开始被检查工具当成了错误，查了一下才知道Hexo本身就同时支持单复数两种写法，所以最后改成了兼容处理。

## 3. 自动生成封面图

### 3.1 分析原来的封面

之前每篇文章的封面都是我在图片编辑器里手工做的：把对应分类的横幅图模糊一下，然后在中间加上白色的圆体标题。Agent下载了几张旧封面做对比分析之后，把这个"配方"拆成了几个参数：

- 尺寸`3:2`，背景是分类横幅图按`cover`方式裁剪后做高斯模糊。
- 白色居中标题，字体为圆体，带一点点阴影保证在浅色背景上也能看清。
- 标题长的时候自动拆成2~3行。

我自己已经忘了当时用的是什么字体，最后选择了开源的[Resource Han Rounded][5]，这是基于思源黑体修改的圆体字体，使用SIL OFL协议，可以免费商用。

### 3.2 用Node.js画封面

博客本身是Node.js环境，所以封面生成也直接用Node来做。画图库选的是[@napi-rs/canvas][6]，它底层是Google的`Skia`引擎，并且提供了预编译好的二进制包，不需要像老牌的`node-canvas`那样在Windows上折腾`node-gyp`和各种编译环境，而且支持浏览器Canvas里的`ctx.filter`，模糊效果一行就能搞定。核心代码大概是这样：

```javascript
// 以cover方式裁剪：按较大的缩放比例铺满画布，再多放大2%避免模糊后边缘发黑
const scale = Math.max(W / img.width, H / img.height) * 1.02;
const dw = img.width * scale;
const dh = img.height * scale;
ctx.filter = 'blur(7px)';
ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
ctx.filter = 'none';

// 白色居中标题 + 柔和阴影
ctx.font = `${fontSize}px CoverRounded`;
ctx.textAlign = 'center';
ctx.textBaseline = 'middle';
ctx.fillStyle = '#ffffff';
ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
ctx.shadowBlur = 14;
lines.forEach((line, i) => ctx.fillText(line, W / 2, startY + i * lineHeight));
```

这里多放大的那`2%`是个小细节：高斯模糊在图片边缘取样时会混入画布外的透明像素，导致四周出现一圈暗边，稍微放大一点让边缘超出画布就可以避免。

标题的自动换行也花了点心思。中文字符和英文字母宽度不一样，所以在计算长度时把一个汉字算作1个单位、英文字母和数字算作0.58个单位，超过约11个单位就按总长度平均拆成2~3行，并且保证英文单词、书名号和括号里的内容不会被拆开。如果对自动拆分不满意，也可以用`|`手动指定换行位置（具体实现见8.3节）。

### 3.3 效果对比

为了验证效果，让Agent用工具重新生成了几篇旧文章的封面，然后和我当年手工做的原版放在一起对比，经过几轮调整模糊程度和字重之后，基本已经看不出区别了：

![左边是原版，右边是工具生成的版本](https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/posts/44-AI_agent_blog_workflow/03.png)

而且原来的封面直接用的是横幅原图的`6000×4000`分辨率，单张就有1MB多，作为首页的缩略图其实完全没必要。现在统一输出`1500×1000`、质量88的jpg，每张只有100KB左右，首页的加载速度也能快一些。现在每次新建文章，封面都会跟着自动生成：

```bash
npm run blog -- new --title "和AI Agent一起重构博客工作流" --category 博客维护 --slug AI_agent_blog_workflow --tags "Hexo,GitHub,AI Agent"
```

## 4. 图床：再次踩坑jsDelivr

### 4.1 @latest的真正含义

在[第9篇][2]中我曾经研究过`jsDelivr`的缓存问题，当时的解决方案是把所有链接都改成`@latest`，然后在修改图片时换一个文件名。这次在处理第43篇的时候却发现，2025年上传的几张图片用`@latest`访问全部返回`403`。

翻了一下jsDelivr的[官方文档][7]才弄明白，`@latest`其实只能解析到仓库最新的一个符合语义化版本规范的`release`（tag），而不是分支上的最新提交：

> Omit the version completely or use "latest" to load the latest one (only works with valid semver versions)

而我的`Pics`仓库最后一次发布release是2024年9月的`v1.0.35`，之后用PicGo上传的图片虽然都已经在`main`分支里了，但它们并不存在于任何一个release中，所以自然也就访问不到。当年之所以一直没出问题，是因为我那时候还有定期发布release的习惯。

### 4.2 改用@main

解决方法也很简单，新上传的图片统一改用分支名`@main`来引用：

```
https://cdn.jsdelivr.net/gh/0Rayhlei0/Pics@main/posts/44-AI_agent_blog_workflow/01.png
```

文档里对不同引用方式的缓存时间写得很清楚：

- 分支（`@main`）：缓存12小时。
- 版本别名（包括`@latest`）：缓存7天。

所以用`@main`的话上传完马上就能访问，修改同名文件最多也就等12个小时。另外当年第9篇里提到"已经用不了"的`purge`功能现在也正式恢复了，只需要把链接中的`cdn.jsdelivr.net`换成`purge.jsdelivr.net`请求一次就可以强制刷新缓存，工具在覆盖上传已有图片时会自动做这一步。

### 4.3 整理图床：一篇文章一个文件夹

Typora时代的图床其实一直很乱：所有封面都堆在`cover_img/`，所有文章里的图片都堆在`post_img/`，文件名大多是`image-20220301124556871.png`这样的时间戳，单看文件名根本不知道是哪篇文章用的，也不知道哪些图片已经没有文章在用了。

这次干脆让Agent把整个`Pics`仓库重新整理了一遍，改成每篇文章一个文件夹，文件夹名和文章文件名保持一致：

```
Pics/
├── blog_img/                   # 各分类的横幅图和logo，多篇文章共用，保持不动
├── posts/
│   ├── 29-Paperstudy_attention_is_all_you_need/
│   │   ├── cover.png           # 封面
│   │   ├── 01-RNN-unrolled.png # 按在文章中出现的顺序编号，有意义的原文件名保留为后缀
│   │   ├── 02.webp
│   │   └── ...
│   └── 44-AI_agent_blog_workflow/
├── unused/                     # 没有任何文章引用的图片
└── legacy-map.json             # 旧路径 -> 新路径的对照表
```

整理的过程交给了工具里新加的`organize`命令：

```bash
npm run blog -- organize all --dry-run   # 先预览会怎么移动
npm run blog -- organize all             # 移动文件、提交推送、替换文章中的链接
```

它会扫描每篇文章引用的图片，按出现顺序重新命名后用`git mv`移动到对应的文件夹，再把文章里的链接统一替换成`@main`的新地址。这里有几个值得记一下的细节：

1. `git mv`并不会让仓库变大。git是按文件内容的哈希值来存储对象的，移动或重命名只是改变了目录树中的指向，图片本身的数据并不会再存一份。
2. 旧链接不会失效。旧的release `v1.0.35`里仍然是原来的目录结构，所以别处还在用`@latest/post_img/...`的链接依然可以访问。
3. 代码块里的链接不替换。比如上面4.2节里举例用的链接是正文内容的一部分，并不是真正要显示的图片，所以工具只处理代码块以外的部分。
4. 一共移动了133张图片，另外有8张没有任何文章引用的图片被放进了`unused/`。以后如果在其他电脑上还有用旧路径写的草稿，再运行一次`organize`就会根据`legacy-map.json`自动修正链接。

另外一个小插曲是，刚推送完的几分钟内检查链接时偶尔会遇到`403`，过一会儿再访问就恢复正常了。这是因为新路径第一次被请求时，jsDelivr的各个边缘节点需要回源到GitHub拉取文件，大量并发请求时会被暂时拒绝，等缓存建立起来之后就不会再出现了。

## 5. GitHub认证：从过期Token到浏览器登录

### 5.1 问题

第一次让工具上传图片就失败了，返回`HTTP 401`。检查之后发现几处认证全都"过期"了：

- PicGo里配置的是一个经典的`Personal access token (classic)`，已经过期了。
- 本地的`SSH key`也已经被GitHub拒绝了（大概是早就从账号里移除了），`git push`同样失败。
- 电脑上的`git`居然还是2017年的`2.14.3`版本，来自Visual Studio自带的`Team Explorer`，而且在PATH中排在最前面。

### 5.2 几种方案的对比

现在GitHub推荐的认证方式和几年前已经有不少变化，这次了解到的几种方案如下：

| 方案 | 说明 | 适合场景 |
| --- | --- | --- |
| Classic PAT | 老式Token，权限粒度粗，一个Token能访问账号下所有仓库 | 不推荐再用 |
| Fine-grained PAT | 新式[Token][8]，可以限定只能访问某一个仓库的某几种权限，必须设置过期时间 | PicGo这类只能填Token的工具 |
| Git Credential Manager | Git for Windows自带的[凭据管理器][9]，第一次push时弹出浏览器用OAuth登录，凭据存在Windows凭据管理器中 | 日常的`git push`和`hexo d` |
| SSH key | 传统方式，需要自己生成和管理密钥 | 习惯命令行的用户 |

### 5.3 最终方案

最后我选择了以`Git Credential Manager`为主、`Fine-grained PAT`为辅的组合：

1. 用`winget`把Git升级到最新的`2.56`版本，新版Git for Windows自带`Git Credential Manager`：

```powershell
winget install --id Git.Git -e --source winget
```

2. 把系统PATH里那两条Visual Studio自带的旧版git路径删掉，否则`hexo d`调用的依然会是旧版git。
3. Windows凭据管理器里还残留着一条很早以前保存的`git:https://github.com`旧凭据，GitHub早就不支持用密码做git认证了，所以一直报`Password authentication is not supported`，删掉之后再push就会弹出浏览器登录窗口了。
4. 把博客仓库的remote从SSH地址改成HTTPS地址，这样部署和源文件备份都走同一套浏览器登录。

```bash
git remote set-url origin https://github.com/0Rayhlei0/0Rayhlei0.github.io.git
```

这样一来，图片上传、网站部署和源文件备份全都不需要再手动管理Token了。至于PicGo插件，如果我想要像以前在Typora里一样"粘贴即上传"，就再单独申请一个只能访问`Pics`仓库、只有`Contents`读写权限的Fine-grained Token即可，就算泄露了影响范围也非常有限。

### 5.4 一个小插曲

为了让上传可以走git而不是API，需要把`Pics`仓库克隆到本地，结果第一次克隆到一半就失败了：

```
error: RPC failed; curl 92 HTTP/2 stream 5 reset by server (error 0x8 CANCEL)
fatal: early EOF
```

这个仓库有将近200MB，大文件在`HTTP/2`下传输时连接被服务器重置了。解决方法是只克隆最新的一次提交（图床并不需要历史记录），并且强制使用`HTTP/1.1`：

```bash
git -c http.version=HTTP/1.1 clone --depth 1 https://github.com/0Rayhlei0/Pics.git
```

## 6. 在VS Code里写作

之前一直用Typora写博客，主要就是因为它配合PicGo可以把图片拖进去就自动上传。但Typora里没办法让Agent帮我润色和修改文章，所以这次决定转到VS Code。好在VS Code现在自带的[Markdown功能][10]已经可以覆盖大部分需求了：

- `Ctrl+K V`可以在侧边打开实时预览。
- 直接`Ctrl+V`粘贴截图，VS Code会自动把图片保存到指定的文件夹并插入Markdown链接。

保存位置可以在仓库的`.vscode/settings.json`里设置，我把文章里粘贴的图片统一放到了一个不会被提交的暂存文件夹中，每篇文章一个子文件夹：

```json
{
  "markdown.copyFiles.destination": {
    "/source/_posts/*.md": "/tools/paste/${documentBaseName}/"
  },
  "markdown.editor.filePaste.enabled": "always"
}
```

写完之后执行下面的命令（或者直接和Agent说"上传第44篇的图片"），工具就会把这些本地图片按在文章中出现的顺序命名为`01.png`、`02.png`……提交到`Pics`仓库中这篇文章的文件夹里，然后把文章里的本地路径全部替换成`@main`的CDN链接：

```bash
npm run blog -- images 44
```

这篇文章里的三张图就是这样传上去的。另外如果想要即时上传，也可以用`vs-picgo`插件的`Ctrl+Alt+U`，它和PicGo共用同一份配置文件，上传的图片会先放在`inbox/`文件夹里，之后再用`organize`归档到对应文章的文件夹。

## 7. 检查与发布

最后的发布流程和以前差不多，只是在前面加了一步检查：

```bash
npm run blog -- check 44 --online         # 规范检查 + 图片链接检查
npx hexo clean; npx hexo g; npx hexo s    # 本地预览
npx hexo d                                # 部署到GitHub Pages
git add -A; git commit -m "post 44"; git push origin hexo   # 备份源文件
```

最后一步备份源文件就是[第27篇][3]里介绍的多设备同步方法，网站的源文件放在`hexo`分支，生成的静态网页放在`main`分支。

还有一个顺手发现的小坑：这篇文章附带的手册是一个独立的HTML文件，放在`source/attachment`下面时会被Hexo当成页面套上主题模板再渲染一遍，所以需要在`_config.yml`里把附件文件夹设置为跳过渲染：

```yaml
skip_render:
  - attachment/**
```

## 8. 代码拆解：blog.js是怎么写的

前面几节讲的都是"做了什么"，这一节简单拆一下工具本身，看看Agent是怎么把这些功能组织到一起的，完整代码可以在[博客仓库的`hexo`分支][11]里找到。

### 8.1 整体结构

整个工具只有一个800行左右的文件，没有用任何命令行框架，从下往上大致可以分成四层：

| 层 | 主要函数 | 作用 |
| --- | --- | --- |
| 工具函数 | `parseArgs`、`request`、`mapLimit`、`readFrontMatter` | 参数解析、HTTP请求、并发控制、读取文章头 |
| 图床路径 | `picsRefs`、`outsideCode`、`imageName` | 找出文章引用了哪些图片、决定新文件名 |
| 封面 | `splitLines`、`renderCover` | 标题断行和绘图 |
| 上传 | `uploadViaGit`、`uploadViaApi`、`waitForCdn` | 两种上传方式以及确认CDN可以访问 |

最上面是各个`cmdXxx`命令函数，入口的`main`只负责把命令分发出去：

```javascript
async function main() {
  const args = parseArgs(process.argv.slice(2));   // --key value → args.key，其余放进 args._
  switch (args._.shift()) {
    case 'new': await cmdNew(args); break;
    case 'cover': await cmdCover(args); break;
    case 'images': await cmdImages(args); break;
    case 'organize': await cmdOrganize(args); break;
    case 'check': await cmdCheck(args); break;
    // ...
  }
}
```

第三方依赖只有两个：Hexo本身就带的`hexo-front-matter`，以及画图用的`@napi-rs/canvas`。HTTP请求用的是Node自带的`https`模块，调用git用的是`child_process`。另外我的博客环境还是Node 16，所以代码里也刻意避开了`fetch`这类比较新的API。

### 8.2 规范检查

读取文章头直接复用了`hexo-front-matter`，也就是Hexo自己用的解析器，这样工具看到的内容和Hexo生成网页时看到的是完全一致的，前面提到的`category:`单数写法也是这样才发现的。每条规范检查的结果分为两级：`ERROR`会让命令以非0状态退出，必须修复；`WARN`只是提醒。

加上`--online`时，每个图片链接都会用`HEAD`请求访问一次，只拿响应头不下载内容，毕竟有的旧封面有十几MB。请求是并发发出的，并发数由一个很短的`mapLimit`函数控制：

```javascript
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; results[k] = await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
```

原理是同时启动`limit`个worker，它们共享同一个下标`i`，各自领取下一个任务。因为JavaScript是单线程的，`i++`不会出现多线程那样的竞争问题。一开始并发数设的是8，结果在4.3节整理完图床之后，大量请求同时打到还没有缓存的新路径上，jsDelivr会随机返回`403`。最后把并发数降到2，再给每个请求加上3次重试，就稳定了。

### 8.3 封面标题的断行

3.2节里提到标题会自动拆行，核心是下面这个函数：

```javascript
function splitLines(text, maxUnits = 11) {
  const total = textUnits(text);              // 汉字算1，其他字符算0.58
  if (total <= maxUnits + 1) return [text];
  const tokens = text.match(/《[^》]*》|\([^)]*\)|（[^）]*）|[A-Za-z0-9.+#&'_-]+|\s+|./gu);
  const lineCount = Math.min(3, Math.ceil(total / maxUnits));
  const target = total / lineCount;           // 每行的理想长度
  // 逐个token往当前行里放，如果放进去之后离target更远而且超过了target，就换行
  // ...
}
```

几个关键点：

1. `textUnits`按字符宽度加权，避免英文多的标题被误判为太长。
2. 正则把标题切成不可再分的token：书名号、中英文括号里的内容、连续的英文单词各算一个整体，其余的字符逐个成为token，所以`《财务报表分析》`这样的内容不会被拆到两行。
3. 先根据总长度决定行数（最多3行），再贪心地让每一行尽量接近平均长度。

比如`和AI Agent一起重构博客工作流`会被拆成`和AI Agent一起`和`重构博客工作流`，而`CFA一级《财务报表分析》学习笔记`则会拆成`CFA一级《财务报表分析》`和`学习笔记`，宁可两行长短不一，也不拆开书名号。断行之后`renderCover`还会用`ctx.measureText`量一下最长的一行，超过画布宽度的84%就每次把字号缩小4px，直到放得下为止。

### 8.4 两条上传通道

上传统一由`uploadFiles`负责，本地有`Pics`仓库的克隆就走git，没有的话才用Token调用API：

- **git通道**：用`spawnSync`直接执行git命令，依次`pull --rebase`、复制文件、`add`、`commit`、`push`，登录交给Git Credential Manager处理。命令参数是以数组形式传给git的，不经过shell，所以`Personal Blogs`这样带空格的路径也不需要额外处理引号。
- **API通道**：调用GitHub的[Contents API][13]，先`GET`一次看文件是否已经存在（覆盖已有文件时需要带上它的`sha`），再把文件内容转成Base64后`PUT`上去。

上传完成之后，`waitForCdn`会每隔5秒访问一次CDN链接，最多8次，确认可以访问了才算成功。如果是覆盖已有的图片，还会先请求一次`purge.jsdelivr.net`刷新缓存。

### 8.5 只改代码块之外的链接

整理图床时最需要小心的就是替换链接。像4.2节的例子那样，写在代码块里的链接是文章内容的一部分，不能被替换掉，所以有了这个函数：

```javascript
function outsideCode(raw, fn) {
  const re = /^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*\r?$|`[^`\n]*`/gm;
  let out = '', last = 0, m;
  while ((m = re.exec(raw))) {
    out += fn(raw.slice(last, m.index)) + m[0];   // 代码之间的文字交给fn处理，代码原样保留
    last = m.index + m[0].length;
  }
  return out + fn(raw.slice(last));
}
```

正则有两个分支：第一个匹配围栏代码块，开头的```` ``` ````或`~~~`被捕获成`\1`，结尾必须用同样的符号闭合；`m`标志让`^`和`$`可以匹配每一行的开头结尾。第二个分支匹配行内代码。找出的代码片段原样保留，代码之间的文字才交给`fn`处理。找出文章引用了哪些图片的`picsRefs`和`organize`替换链接都是建立在这个函数之上的。

新文件名由`imageName`决定：两位数的序号，加上原文件名中有意义的部分作为后缀。像`image-20220301124556871`这种时间戳、`v2-bb14e7...`这种哈希值和`eAKQu`这种看不出含义的名字会被去掉，`RNN-unrolled`这种则会保留下来。每次移动文件的同时会把"旧路径→新路径"记录到`legacy-map.json`里，所以同一篇文章就算重复运行`organize`，第二次也只会更新链接，不会再移动一遍文件。

### 8.6 不经过聊天窗口的Token

最后是PicGo的Token。Token是密钥，不应该出现在和Agent的聊天记录里，所以工具提供了一个`token`命令让我自己在终端里粘贴，涉及两个小技巧：

1. **隐藏输入**：`promptHidden`通过[`process.stdin.setRawMode(true)`][12]把终端切换成原始模式，此时终端不会回显输入的字符，回车、退格和`Ctrl+C`都要自己处理，最后只打印几个`*`作为确认。
2. **不留痕迹地验证写权限**：先请求一次仓库信息，返回`401`说明Token无效，返回`404`说明没有授权访问`Pics`。然后调用[Git Blobs API][14]创建一个blob对象，能创建成功就说明有写权限。这个blob没有被任何提交引用，所以仓库里的文件不会有任何变化，之后会被GitHub自动清理掉。另外GitHub的响应头`github-authentication-token-expiration`里还带着Token的到期时间，顺便打印出来。

只有两步验证都通过了，Token才会被写进`~/.picgo/config.json`。

# 最后

整个搭建过程下来，最大的感受是Agent非常适合处理这种"规则明确但很繁琐"的工作，而且在这个过程中我也顺便补上了不少知识，比如jsDelivr的`@latest`到底指向哪里、GitHub现在推荐的认证方式、VS Code的粘贴图片设置等等，这些都是以前遇到问题时随便找个能用的办法绕过去、没有真正弄明白的东西。

当然，写作本身还是要自己来的，毕竟写博客的初衷就是记录自己学习的过程。现在终于可以把精力都放在内容上了，希望以后的更新频率能比过去两年高一点吧。

[第44篇]

[1]: /attachment/44.blog_handbook.html	"博客工作流使用手册"
[2]: http://raylei.space/2022/03/09/9-keep-cdn-pics-updated/	"Jsdelivr CDN的图片缓存更新的解决方案"
[3]: http://raylei.space/2023/02/17/27-Blogging_on_multiple_devices/	"多电脑端同步更新博客"
[4]: https://docs.github.com/en/copilot/customizing-copilot/adding-repository-custom-instructions-for-github-copilot	"Adding repository custom instructions for GitHub Copilot"
[5]: https://github.com/CyanoHao/Resource-Han-Rounded	"Resource Han Rounded"
[6]: https://github.com/Brooooooklyn/canvas	"@napi-rs/canvas"
[7]: https://github.com/jsdelivr/jsdelivr#readme	"jsDelivr documentation"
[8]: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens	"Managing your personal access tokens"
[9]: https://github.com/git-ecosystem/git-credential-manager	"Git Credential Manager"
[10]: https://code.visualstudio.com/docs/languages/markdown	"Markdown and Visual Studio Code"
[11]: https://github.com/0Rayhlei0/0Rayhlei0.github.io/blob/hexo/tools/blog.js	"tools/blog.js"
[12]: https://nodejs.org/api/tty.html#readstreamsetrawmodemode	"Node.js readStream.setRawMode"
[13]: https://docs.github.com/en/rest/repos/contents	"GitHub REST API: Repository contents"
[14]: https://docs.github.com/en/rest/git/blobs	"GitHub REST API: Git blobs"
