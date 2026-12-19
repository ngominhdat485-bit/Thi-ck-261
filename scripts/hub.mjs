#!/usr/bin/env node
/**
 * Zero-dependency Exam Hub manager for static GitHub Pages hubs.
 * Commands:
 *   node scripts/hub.mjs add --subject "Tên môn" --file "path/to/exam.html" [--slug mon-slug] [--doc index.html] [--version v7.0] [--label "Tên hiển thị"]
 *   node scripts/hub.mjs rebuild
 *   node scripts/hub.mjs remove --slug mon-slug [--doc file.html]
 *   node scripts/hub.mjs new-period --name "Thi-GK-262" --out "../thi-gk-262" [--description "..."]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HUB_ROOT = path.resolve(__dirname, "..");
const MON_DIR = path.join(HUB_ROOT, "mon");
const CATALOG_PATH = path.join(HUB_ROOT, "catalog.json");
const INDEX_PATH = path.join(HUB_ROOT, "index.html");

function parseArgs(argv) {
  const cmd = argv[0] || "rebuild";
  const opts = {};
  for (let i = 1; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        opts[key] = true;
      } else {
        opts[key] = next;
        i++;
      }
    }
  }
  return { cmd, opts };
}

function slugify(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "mon-hoc";
}

function decodeHtmlEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function asciiEscapeHtml(str) {
  let out = "";
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0);
    out += cp > 127 ? `&#x${cp.toString(16).toUpperCase()};` : ch;
  }
  return out;
}

function todayIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDateFromStat(stat) {
  const d = stat ? stat.mtime : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function readJsonSafe(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeUtf8(filePath, text, withBom = false) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const body = text.replace(/^\uFEFF/, "");
  const buf = withBom
    ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, "utf8")])
    : Buffer.from(body, "utf8");
  fs.writeFileSync(filePath, buf);
}

function detectVersion(fileName, subtitle, storeKey) {
  const fromFile = String(fileName || "").match(/b[aả]n[_\s-]*(\d+(?:\.\d+)?)/i);
  if (fromFile) return `v${fromFile[1]}`;
  const fromSub = String(subtitle || "").match(/\bv(\d+(?:\.\d+)?)\b/i);
  if (fromSub) return `v${fromSub[1]}`;
  const fromKey = String(storeKey || "").match(/_v(\d+(?:\.\d+)?)$/i);
  if (fromKey) return `v${fromKey[1]}`;
  return "";
}

/**
 * Idempotently patches an exam HTML file for Exam Hub:
 * - Hides #btnExport cleanly via CSS (keeps JS event listeners intact)
 * - Injects "← Danh sách môn" link in .brand and "← Môn" in #mobileBar
 * - Injects tiny #set=<key> hash selector script so homepage set pills open the exact tab
 * - Keeps all injected content pure ASCII (UTF-8 BOM + 0 bytes > 127 preserved)
 */
function patchExamHtml(rawHtml) {
  const hasBom = rawHtml.charCodeAt(0) === 0xfeff;
  let html = hasBom ? rawHtml.slice(1) : rawHtml;

  // Remove any previous hub patch blocks to guarantee idempotency
  html = html
    .replace(/\r?\n?<!-- HUB_STYLE_START -->[\s\S]*?<!-- HUB_STYLE_END -->/g, "")
    .replace(/\r?\n?<!-- HUB_BACK_START -->[\s\S]*?<!-- HUB_BACK_END -->/g, "")
    .replace(/\r?\n?<!-- HUB_MB_BACK_START -->[\s\S]*?<!-- HUB_MB_BACK_END -->/g, "")
    .replace(/\r?\n?<!-- HUB_HASH_START -->[\s\S]*?<!-- HUB_HASH_END -->/g, "")
    .replace(/\r?\n?<!-- HUB_SYNC_START -->[\s\S]*?<!-- HUB_SYNC_END -->/g, "");

  const hubStyle = [
    "<!-- HUB_STYLE_START -->",
    "<style>",
    "  #btnExport { display: none !important; }",
    "  .hub-nav-row { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap; }",
    "  .hub-back-link {",
    "    display: inline-flex; align-items: center; gap: 4px;",
    "    padding: 2px 8px; border-radius: 6px;",
    "    border: 1px solid var(--border); background: var(--surface-2);",
    "    color: var(--primary); font-size: 11.5px; font-weight: 700;",
    "    text-decoration: none; line-height: 1.35;",
    "  }",
    "  .hub-back-link:hover { border-color: var(--primary); background: var(--primary-soft); }",
    "  .hub-donate-btn {",
    "    display: inline-flex; align-items: center; gap: 4px;",
    "    padding: 2px 8px; border-radius: 6px;",
    "    border: 1px solid #f472b6; background: #fdf2f8;",
    "    color: #be185d; font-size: 11.5px; font-weight: 700;",
    "    line-height: 1.35; cursor: pointer;",
    "  }",
    "  .hub-donate-btn:hover { border-color: #db2777; background: #fce7f3; }",
    "  [data-theme='dark'] .hub-donate-btn { border-color: #9d174d; background: #2c1020; color: #f9a8d4; }",
    "  [data-theme='dark'] .hub-donate-btn:hover { border-color: #f472b6; background: #3d152b; }",
    "  .hub-back-mini {",
    "    display: inline-flex; align-items: center; padding: 3px 7px;",
    "    border-radius: 6px; border: 1px solid var(--border);",
    "    background: var(--surface-2); color: var(--primary);",
    "    font-size: 11px; font-weight: 700; text-decoration: none; white-space: nowrap;",
    "  }",
    "  @media (max-width: 920px), (max-height: 540px) {",
    "    .hub-nav-row { margin-bottom: 3px; }",
    "    .hub-back-link, .hub-donate-btn { font-size: 11px; padding: 2px 7px; }",
    "  }",
    "</style>",
    "<!-- HUB_STYLE_END -->"
  ].join("\n");

  const backLink = `<!-- HUB_BACK_START --><div class="hub-nav-row"><a class="hub-back-link" href="../../index.html">${asciiEscapeHtml("← Danh sách môn")}</a><button type="button" class="hub-donate-btn" data-agy-donate="1">${asciiEscapeHtml("♥ Ủng hộ")}</button></div><!-- HUB_BACK_END -->`;
  const mbBackLink = `<!-- HUB_MB_BACK_START --><a class="hub-back-mini" href="../../index.html">${asciiEscapeHtml("← Môn")}</a><!-- HUB_MB_BACK_END -->`;
  const hashScript = [
    "<!-- HUB_HASH_START -->",
    "<script>",
    "(function(){",
    '  function openFromHash(){',
    '    var m=(location.hash||"").match(/^#set=([A-Za-z0-9_-]+)$/);',
    '    if(!m) return;',
    '    var b=document.querySelector(\'#examTabs [data-tab="\'+m[1]+\'"]\');',
    '    if(b) b.click();',
    '  }',
    '  openFromHash();',
    '  window.addEventListener("hashchange", openFromHash);',
    "})();",
    "</script>",
    "<!-- HUB_HASH_END -->"
  ].join("\n");

  const storeKeyM = html.match(/STORE_KEY\s*=\s*["']([^"']+)["']/);
  const prevKeysM = html.match(/PREV_STORE_KEYS\s*=\s*(\[[\s\S]*?\])/);
  const metaObj = {
    mode: "exam",
    storeKey: storeKeyM ? storeKeyM[1] : "",
    prevStoreKeys: []
  };
  if (prevKeysM) {
    try {
      const parsedPrev = JSON.parse(prevKeysM[1]);
      if (Array.isArray(parsedPrev)) metaObj.prevStoreKeys = parsedPrev;
    } catch {}
  }
  const syncBlock = [
    "<!-- HUB_SYNC_START -->",
    `<script>window.__EXAM_HUB_META__=${JSON.stringify(metaObj).replace(/<\/script>/gi, "<\\/script>")};</script>`,
    '<script defer src="../../sync.js?v=2"></script>',
    '<script defer src="../../donate.js"></script>',
    "<!-- HUB_SYNC_END -->"
  ].join("\n");

  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${hubStyle}\n</head>`);
  }
  if (/<div class="brand">\s*/i.test(html)) {
    html = html.replace(/<div class="brand">\s*/i, (m) => `${m}${backLink}\n        `);
  }
  if (/<div class="mb-btns">\s*/i.test(html)) {
    html = html.replace(/<div class="mb-btns">\s*/i, (m) => `${m}${mbBackLink}\n      `);
  }
  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${hashScript}\n${syncBlock}\n</body>`);
  }

  return { text: html, hasBom };
}

function extractExamMetadata(htmlText, fileName, fallbackVersion = "") {
  const clean = htmlText.replace(/^\uFEFF/, "");
  const titleM = clean.match(/<title>([\s\S]*?)<\/title>/i);
  const h1M = clean.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const subM = clean.match(/<div class="sub">([\s\S]*?)<\/div>/i);
  const storeKeyM = clean.match(/STORE_KEY\s*=\s*["']([^"']+)["']/);
  const prevKeysM = clean.match(/PREV_STORE_KEYS\s*=\s*(\[[\s\S]*?\])/);
  const dataM = clean.match(/<script\s+id="examSetsData"\s+type="application\/json">([\s\S]*?)<\/script>/i);

  const title = decodeHtmlEntities(h1M ? h1M[1] : (titleM ? titleM[1] : fileName)).trim();
  const subtitle = decodeHtmlEntities(subM ? subM[1] : "").trim();
  const storeKey = storeKeyM ? storeKeyM[1] : "";
  let prevStoreKeys = [];
  if (prevKeysM) {
    try {
      const arr = JSON.parse(prevKeysM[1]);
      if (Array.isArray(arr)) prevStoreKeys = arr;
    } catch {}
  }

  let sets = [];
  let questionCount = 0;
  let svgCount = 0;
  if (dataM) {
    try {
      const parsed = JSON.parse(dataM[1].replace(/<\\\//g, "</"));
      if (Array.isArray(parsed)) {
        sets = parsed.map((s) => {
          const qs = Array.isArray(s.questions) ? s.questions : [];
          questionCount += qs.length;
          for (const q of qs) {
            const hasSvg = (typeof q?.svg === "string" && q.svg.includes("<svg"))
              || (typeof q?.hinh_ve === "string" && q.hinh_ve.includes("<svg"))
              || (typeof q?.hinh_ve?.svg === "string" && q.hinh_ve.svg.includes("<svg"))
              || (typeof q?.de === "string" && q.de.includes("<svg"));
            if (hasSvg) svgCount++;
          }
          return {
            key: s.key || "",
            label: s.label || s.title || s.key || "Đề",
            subtitle: s.subtitle || s.sub || "",
            count: qs.length,
            isNew: Boolean(s.isNew)
          };
        });
      }
    } catch (err) {
      console.warn(`[WARN] Không parse được examSetsData trong ${fileName}: ${err.message}`);
    }
  }

  const version = fallbackVersion || detectVersion(fileName, subtitle, storeKey);
  const hasNew = sets.some((s) => s.isNew);
  return {
    title,
    subtitle,
    version,
    storeKey,
    prevStoreKeys,
    setCount: sets.length,
    questionCount,
    svgCount,
    hasNew,
    sets
  };
}

function rebuildHub(opts = {}) {
  fs.mkdirSync(MON_DIR, { recursive: true });
  const existingCatalog = readJsonSafe(CATALOG_PATH, {
    period: opts.period || "Thi-CK-261",
    slug: slugify(path.basename(HUB_ROOT)),
    description: "Chọn môn học bên dưới để vào làm đề trực tiếp — tiến độ tự lưu trên trình duyệt của bạn.",
    updatedAt: todayIso(),
    subjects: []
  });

  const dirs = fs.readdirSync(MON_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const subjects = [];
  for (const slug of dirs) {
    const subjDir = path.join(MON_DIR, slug);
    const metaPath = path.join(subjDir, "subject.json");
    const subjMeta = readJsonSafe(metaPath, { name: "", docs: {} });

    const htmlFiles = fs.readdirSync(subjDir, { withFileTypes: true })
      .filter((f) => f.isFile() && /\.html?$/i.test(f.name))
      .map((f) => f.name)
      .sort((a, b) => {
        if (a.toLowerCase() === "index.html") return -1;
        if (b.toLowerCase() === "index.html") return 1;
        return a.localeCompare(b, "vi");
      });

    if (htmlFiles.length === 0) continue;

    const docs = [];
    let latestDate = "";

    for (const fileName of htmlFiles) {
      const fullPath = path.join(subjDir, fileName);
      const raw = fs.readFileSync(fullPath, "utf8");
      const patched = patchExamHtml(raw);
      const currentNoBom = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
      if (patched.text !== currentNoBom) {
        writeUtf8(fullPath, patched.text, true);
      }

      const stat = fs.statSync(fullPath);
      const docMetaOverride = (subjMeta.docs && subjMeta.docs[fileName]) || {};
      const extracted = extractExamMetadata(patched.text, docMetaOverride.sourceFile || fileName, docMetaOverride.version || "");
      const updatedAt = docMetaOverride.updatedAt || formatDateFromStat(stat);
      if (updatedAt > latestDate) latestDate = updatedAt;

      docs.push({
        file: fileName,
        href: `mon/${slug}/${fileName}`,
        label: docMetaOverride.label || "",
        title: extracted.title,
        subtitle: extracted.subtitle,
        version: extracted.version,
        storeKey: extracted.storeKey,
        prevStoreKeys: extracted.prevStoreKeys,
        setCount: extracted.setCount,
        questionCount: extracted.questionCount,
        svgCount: extracted.svgCount,
        hasNew: extracted.hasNew,
        sets: extracted.sets,
        updatedAt
      });
    }

    const fallbackName = docs[0].title || slug;
    subjects.push({
      slug,
      name: subjMeta.name || fallbackName,
      order: typeof subjMeta.order === "number" ? subjMeta.order : 999,
      updatedAt: latestDate || todayIso(),
      docs
    });
  }

  subjects.sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name, "vi"));
  const cleanSubjects = subjects.map(({ order, ...rest }) => rest);

  const nextCatalog = {
    period: opts.period || existingCatalog.period || "Thi-CK-261",
    slug: existingCatalog.slug || slugify(path.basename(HUB_ROOT)),
    description: opts.description || existingCatalog.description || "Chọn môn học bên dưới để vào làm đề trực tiếp — tiến độ tự lưu trên trình duyệt của bạn.",
    updatedAt: todayIso(),
    subjects: cleanSubjects
  };

  writeUtf8(CATALOG_PATH, JSON.stringify(nextCatalog, null, 2) + "\n", false);

  // Embed fresh catalog JSON into root index.html so it works identically on file:// and GitHub Pages
  if (fs.existsSync(INDEX_PATH)) {
    const idxHtml = fs.readFileSync(INDEX_PATH, "utf8");
    const safeJson = JSON.stringify(nextCatalog).replace(/<\/script>/gi, "<\\/script>");
    const re = /(<script\s+id="hubCatalogData"\s+type="application\/json">)[\s\S]*?(<\/script>)/i;
    if (!re.test(idxHtml)) {
      throw new Error("Không tìm thấy thẻ #hubCatalogData trong index.html");
    }
    const updatedIdx = idxHtml.replace(re, `$1${safeJson}$2`);
    writeUtf8(INDEX_PATH, updatedIdx, false);
  }

  console.log(`REBUILD_OK: ${cleanSubjects.length} môn, ${cleanSubjects.reduce((a, s) => a + s.docs.reduce((x, d) => x + d.setCount, 0), 0)} bộ đề, ${cleanSubjects.reduce((a, s) => a + s.docs.reduce((x, d) => x + d.questionCount, 0), 0)} câu.`);
  for (const s of cleanSubjects) {
    const dSummary = s.docs.map((d) => `${d.file} (${d.setCount} đề, ${d.questionCount} câu${d.version ? ", " + d.version : ""})`).join("; ");
    console.log(`  - [${s.slug}] ${s.name}: ${dSummary}`);
  }
}

function cmdAdd(opts) {
  const srcFile = opts.file;
  const subjectName = opts.subject;
  if (!srcFile) throw new Error("Thiếu tham số --file <duong-dan-tep-html>");
  const absSrc = path.resolve(srcFile);
  if (!fs.existsSync(absSrc)) throw new Error(`Không tìm thấy tệp nguồn: ${absSrc}`);

  const slug = opts.slug ? slugify(opts.slug) : slugify(subjectName || path.basename(absSrc, path.extname(absSrc)));
  const docName = (opts.doc || "index.html").replace(/[\\/]/g, "");
  if (!/\.html?$/i.test(docName)) throw new Error("Tên --doc phải kết thúc bằng .html");

  const subjDir = path.join(MON_DIR, slug);
  fs.mkdirSync(subjDir, { recursive: true });

  const raw = fs.readFileSync(absSrc, "utf8");
  const patched = patchExamHtml(raw);
  const destPath = path.join(subjDir, docName);
  writeUtf8(destPath, patched.text, true);

  const metaPath = path.join(subjDir, "subject.json");
  const subjMeta = readJsonSafe(metaPath, { name: "", docs: {} });
  if (subjectName) subjMeta.name = subjectName;
  if (opts.order !== undefined) subjMeta.order = Number(opts.order);
  if (!subjMeta.docs) subjMeta.docs = {};
  const detectedVer = opts.version || detectVersion(path.basename(absSrc), "", "");
  subjMeta.docs[docName] = {
    ...(subjMeta.docs[docName] || {}),
    sourceFile: path.basename(absSrc),
    version: detectedVer,
    label: opts.label || (subjMeta.docs[docName] && subjMeta.docs[docName].label) || "",
    updatedAt: todayIso()
  };
  writeUtf8(metaPath, JSON.stringify(subjMeta, null, 2) + "\n", false);

  console.log(`ADDED: ${absSrc} -> mon/${slug}/${docName}`);
  rebuildHub();
}

function cmdRemove(opts) {
  if (!opts.slug) throw new Error("Thiếu tham số --slug <slug-mon>");
  const slug = slugify(opts.slug);
  const subjDir = path.join(MON_DIR, slug);
  if (!fs.existsSync(subjDir)) throw new Error(`Không tìm thấy thư mục môn: mon/${slug}`);
  if (opts.doc) {
    const target = path.join(subjDir, opts.doc);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    const metaPath = path.join(subjDir, "subject.json");
    const subjMeta = readJsonSafe(metaPath, null);
    if (subjMeta && subjMeta.docs) {
      delete subjMeta.docs[opts.doc];
      writeUtf8(metaPath, JSON.stringify(subjMeta, null, 2) + "\n", false);
    }
    console.log(`REMOVED_DOC: mon/${slug}/${opts.doc}`);
  } else {
    fs.rmSync(subjDir, { recursive: true, force: true });
    console.log(`REMOVED_SUBJECT: mon/${slug}`);
  }
  rebuildHub();
}

function cmdNewPeriod(opts) {
  const name = opts.name;
  if (!name) throw new Error('Thiếu tham số --name (vd --name "Thi-GK-262")');
  const slug = opts.slug ? slugify(opts.slug) : slugify(name);
  const outDir = path.resolve(HUB_ROOT, opts.out || `../${slug}`);
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) {
    throw new Error(`Thư mục đích đã tồn tại và không rỗng: ${outDir}`);
  }
  fs.mkdirSync(path.join(outDir, "mon"), { recursive: true });
  fs.mkdirSync(path.join(outDir, "scripts"), { recursive: true });

  fs.copyFileSync(path.join(HUB_ROOT, ".nojekyll"), path.join(outDir, ".nojekyll"));
  fs.copyFileSync(path.join(HUB_ROOT, ".gitignore"), path.join(outDir, ".gitignore"));
  fs.copyFileSync(__filename, path.join(outDir, "scripts", "hub.mjs"));
  if (fs.existsSync(path.join(HUB_ROOT, "sync.js"))) {
    fs.copyFileSync(path.join(HUB_ROOT, "sync.js"), path.join(outDir, "sync.js"));
  }
  if (fs.existsSync(path.join(HUB_ROOT, "donate.js"))) {
    fs.copyFileSync(path.join(HUB_ROOT, "donate.js"), path.join(outDir, "donate.js"));
  }
  const srcAssets = path.join(HUB_ROOT, "assets");
  if (fs.existsSync(srcAssets)) {
    fs.cpSync(srcAssets, path.join(outDir, "assets"), { recursive: true });
  }
  if (fs.existsSync(path.join(HUB_ROOT, "README.md"))) {
    fs.copyFileSync(path.join(HUB_ROOT, "README.md"), path.join(outDir, "README.md"));
  }

  const desc = opts.description || `Tổng hợp các bộ đề thi thử trắc nghiệm trong đợt thi ${name}`;
  const freshCatalog = {
    period: name,
    slug,
    description: desc,
    updatedAt: todayIso(),
    subjects: []
  };
  writeUtf8(path.join(outDir, "catalog.json"), JSON.stringify(freshCatalog, null, 2) + "\n", false);

  const idxTpl = fs.readFileSync(INDEX_PATH, "utf8");
  const safeJson = JSON.stringify(freshCatalog).replace(/<\/script>/gi, "<\\/script>");
  const updatedIdx = idxTpl
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${name} — Tổng hợp đề thi thử</title>`)
    .replace(/(<script\s+id="hubCatalogData"\s+type="application\/json">)[\s\S]*?(<\/script>)/i, `$1${safeJson}$2`);
  writeUtf8(path.join(outDir, "index.html"), updatedIdx, false);

  console.log(`NEW_PERIOD_OK: ${outDir}`);
}

const { cmd, opts } = parseArgs(process.argv.slice(2));
try {
  if (cmd === "add") cmdAdd(opts);
  else if (cmd === "rebuild") rebuildHub(opts);
  else if (cmd === "remove") cmdRemove(opts);
  else if (cmd === "new-period") cmdNewPeriod(opts);
  else throw new Error(`Lệnh không hợp lệ: ${cmd}. Hỗ trợ: add | rebuild | remove | new-period`);
} catch (err) {
  console.error("ERROR:", err.message);
  process.exit(1);
}
