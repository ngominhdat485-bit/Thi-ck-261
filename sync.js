/*
 * Two-way Cloud Sync for Exam Hub (Phone <-> Laptop)
 * - Uses Firebase Auth (Google Sign-In) + Cloud Firestore (Spark free tier)
 * - Gracefully no-ops on file:// or offline (localStorage continues working 100%)
 * - Uses LWW-Element-Set merge per set/question so answering on 2 devices merges cleanly
 *   while explicit "Lam lai de nay" / "Lam lai cau sai" resets also propagate cleanly.
 */
(function () {
  "use strict";

  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyDKM81yJhDWVnsm7le8qpKSYcC9aWpf60M",
    authDomain: "thi-exam-hub.firebaseapp.com",
    projectId: "thi-exam-hub",
    storageBucket: "thi-exam-hub.firebasestorage.app",
    messagingSenderId: "978363034732",
    appId: "1:978363034732:web:bbd00696b4c247406b7c49"
  };

  const FB_VER = "11.6.0";
  const FB_CDN = `https://www.gstatic.com/firebasejs/${FB_VER}`;
  const META_PREFIX = "agy_sync_meta_v1__";
  const DEBOUNCE_MS = 900;

  // Skip cloud sync on file:// (offline standalone open)
  if (location.protocol !== "http:" && location.protocol !== "https:") {
    return;
  }

  const pageMeta = window.__EXAM_HUB_META__ || { mode: "hub" };
  const isExamPage = pageMeta.mode === "exam" && Boolean(pageMeta.storeKey);

  // Capture raw Storage.prototype.setItem before hooking it
  const rawSetItem = Storage.prototype.setItem;
  const rawGetItem = Storage.prototype.getItem;

  function lsGet(k) {
    try { return rawGetItem.call(localStorage, k); } catch (_) { return null; }
  }
  function lsSet(k, v) {
    try { rawSetItem.call(localStorage, k, v); } catch (_) {}
  }

  function safeParse(raw) {
    if (!raw || typeof raw !== "string") return null;
    try {
      const obj = JSON.parse(raw);
      return obj && typeof obj === "object" ? obj : null;
    } catch (_) {
      return null;
    }
  }

  function readMeta(storeKey) {
    const m = safeParse(lsGet(META_PREFIX + storeKey));
    return {
      updatedAt: (m && Number(m.updatedAt)) || 0,
      ansTs: (m && m.ansTs && typeof m.ansTs === "object") ? m.ansTs : {},
      delTs: (m && m.delTs && typeof m.delTs === "object") ? m.delTs : {},
      resetTs: (m && m.resetTs && typeof m.resetTs === "object") ? m.resetTs : {},
      flagTs: (m && m.flagTs && typeof m.flagTs === "object") ? m.flagTs : {},
      flagDelTs: (m && m.flagDelTs && typeof m.flagDelTs === "object") ? m.flagDelTs : {},
      setTs: (m && m.setTs && typeof m.setTs === "object") ? m.setTs : {}
    };
  }

  function writeMeta(storeKey, meta) {
    lsSet(META_PREFIX + storeKey, JSON.stringify(meta));
  }

  // Canonical fingerprint ignoring volatile timer elapsedSec so idle timer ticks don't spam Firestore
  function meaningfulFingerprint(app) {
    if (!app || typeof app !== "object" || !app.sets) return "";
    const out = {
      activeKey: app.activeKey || "",
      theme: app.theme || "",
      sets: {}
    };
    const keys = Object.keys(app.sets).sort();
    for (const k of keys) {
      const s = app.sets[k] || {};
      const ans = s.answers && typeof s.answers === "object" ? s.answers : {};
      const flg = s.flags && typeof s.flags === "object" ? s.flags : {};
      const sortedAns = {};
      for (const qid of Object.keys(ans).sort()) sortedAns[qid] = ans[qid];
      const sortedFlg = {};
      for (const qid of Object.keys(flg).sort()) if (flg[qid]) sortedFlg[qid] = true;
      out.sets[k] = {
        answers: sortedAns,
        flags: sortedFlg,
        order: Array.isArray(s.order) ? s.order : [],
        cur: Number(s.cur) || 0
      };
    }
    return JSON.stringify(out);
  }

  // Visible answers/flags fingerprint used to decide whether exam page needs a UI refresh
  function answersFlagsFingerprint(app) {
    if (!app || typeof app !== "object" || !app.sets) return "";
    const out = {};
    for (const k of Object.keys(app.sets).sort()) {
      const s = app.sets[k] || {};
      const ans = s.answers && typeof s.answers === "object" ? s.answers : {};
      const flg = s.flags && typeof s.flags === "object" ? s.flags : {};
      const sa = {};
      for (const qid of Object.keys(ans).sort()) sa[qid] = ans[qid];
      const sf = {};
      for (const qid of Object.keys(flg).sort()) if (flg[qid]) sf[qid] = true;
      out[k] = { a: sa, f: sf };
    }
    return JSON.stringify(out);
  }

  // Diff previous local snapshot against next local snapshot to maintain LWW timestamps
  function updateMetaFromDiff(meta, prevApp, nextApp, now) {
    const m = {
      updatedAt: now,
      ansTs: { ...meta.ansTs },
      delTs: { ...meta.delTs },
      resetTs: { ...meta.resetTs },
      flagTs: { ...meta.flagTs },
      flagDelTs: { ...meta.flagDelTs },
      setTs: { ...meta.setTs }
    };
    const prevSets = (prevApp && prevApp.sets) || {};
    const nextSets = (nextApp && nextApp.sets) || {};
    const allKeys = new Set([...Object.keys(prevSets), ...Object.keys(nextSets)]);

    for (const sk of allKeys) {
      const ps = prevSets[sk] || { answers: {}, flags: {} };
      const ns = nextSets[sk] || { answers: {}, flags: {} };
      const pa = ps.answers || {};
      const na = ns.answers || {};
      const pf = ps.flags || {};
      const nf = ns.flags || {};

      const aTs = { ...(m.ansTs[sk] || {}) };
      const dTs = { ...(m.delTs[sk] || {}) };
      const fTs = { ...(m.flagTs[sk] || {}) };
      const fdTs = { ...(m.flagDelTs[sk] || {}) };
      let changedSet = false;

      const prevAnsKeys = Object.keys(pa);
      const nextAnsKeys = Object.keys(na);

      // Detect full set reset ("Lam lai de nay")
      if (prevAnsKeys.length > 0 && nextAnsKeys.length === 0) {
        m.resetTs[sk] = now;
        changedSet = true;
      }

      for (const qid of nextAnsKeys) {
        if (pa[qid] !== na[qid]) {
          aTs[qid] = now;
          changedSet = true;
        }
      }
      for (const qid of prevAnsKeys) {
        if (na[qid] === undefined) {
          dTs[qid] = now;
          changedSet = true;
        }
      }

      for (const qid of Object.keys(nf)) {
        if (Boolean(nf[qid]) && !pf[qid]) {
          fTs[qid] = now;
          changedSet = true;
        }
      }
      for (const qid of Object.keys(pf)) {
        if (pf[qid] && !nf[qid]) {
          fdTs[qid] = now;
          changedSet = true;
        }
      }

      if (changedSet || ps.cur !== ns.cur) {
        m.setTs[sk] = now;
      }
      m.ansTs[sk] = aTs;
      m.delTs[sk] = dTs;
      m.flagTs[sk] = fTs;
      m.flagDelTs[sk] = fdTs;
    }
    return m;
  }

  // Ensure every existing answer/flag has a baseline timestamp before first merge
  function seedMetaTimestamps(app, meta, fallbackTs) {
    if (!app || !app.sets) return meta;
    const base = meta.updatedAt || fallbackTs;
    const m = {
      updatedAt: base,
      ansTs: { ...meta.ansTs },
      delTs: { ...meta.delTs },
      resetTs: { ...meta.resetTs },
      flagTs: { ...meta.flagTs },
      flagDelTs: { ...meta.flagDelTs },
      setTs: { ...meta.setTs }
    };
    for (const sk of Object.keys(app.sets)) {
      const s = app.sets[sk] || {};
      const aTs = { ...(m.ansTs[sk] || {}) };
      const fTs = { ...(m.flagTs[sk] || {}) };
      for (const qid of Object.keys(s.answers || {})) {
        if (!aTs[qid]) aTs[qid] = base;
      }
      for (const qid of Object.keys(s.flags || {})) {
        if (s.flags[qid] && !fTs[qid]) fTs[qid] = base;
      }
      m.ansTs[sk] = aTs;
      m.flagTs[sk] = fTs;
    }
    return m;
  }

  // Pure LWW-Element-Set merge between local and remote exam progress
  function mergeExamData(localApp, localMetaRaw, remoteApp, remoteMetaRaw) {
    if (!localApp && !remoteApp) return null;
    if (!remoteApp) return { app: localApp, meta: localMetaRaw };
    if (!localApp) return { app: remoteApp, meta: remoteMetaRaw };

    const lm = seedMetaTimestamps(localApp, localMetaRaw, localMetaRaw.updatedAt || 1);
    const rm = seedMetaTimestamps(remoteApp, remoteMetaRaw, remoteMetaRaw.updatedAt || 1);
    const localNewerGlobal = (lm.updatedAt || 0) >= (rm.updatedAt || 0);

    const mergedApp = {
      ...(localNewerGlobal ? remoteApp : localApp),
      ...(localNewerGlobal ? localApp : remoteApp),
      sets: {}
    };

    const mergedMeta = {
      updatedAt: Math.max(lm.updatedAt || 0, rm.updatedAt || 0),
      ansTs: {},
      delTs: {},
      resetTs: {},
      flagTs: {},
      flagDelTs: {},
      setTs: {}
    };

    const lSets = localApp.sets || {};
    const rSets = remoteApp.sets || {};
    const allSetKeys = new Set([...Object.keys(lSets), ...Object.keys(rSets)]);

    for (const sk of allSetKeys) {
      const ls = lSets[sk];
      const rs = rSets[sk];
      if (!ls) {
        mergedApp.sets[sk] = rs;
        mergedMeta.ansTs[sk] = { ...(rm.ansTs[sk] || {}) };
        mergedMeta.delTs[sk] = { ...(rm.delTs[sk] || {}) };
        mergedMeta.resetTs[sk] = rm.resetTs[sk] || 0;
        mergedMeta.flagTs[sk] = { ...(rm.flagTs[sk] || {}) };
        mergedMeta.flagDelTs[sk] = { ...(rm.flagDelTs[sk] || {}) };
        mergedMeta.setTs[sk] = rm.setTs[sk] || 0;
        continue;
      }
      if (!rs) {
        mergedApp.sets[sk] = ls;
        mergedMeta.ansTs[sk] = { ...(lm.ansTs[sk] || {}) };
        mergedMeta.delTs[sk] = { ...(lm.delTs[sk] || {}) };
        mergedMeta.resetTs[sk] = lm.resetTs[sk] || 0;
        mergedMeta.flagTs[sk] = { ...(lm.flagTs[sk] || {}) };
        mergedMeta.flagDelTs[sk] = { ...(lm.flagDelTs[sk] || {}) };
        mergedMeta.setTs[sk] = lm.setTs[sk] || 0;
        continue;
      }

      const lReset = Number(lm.resetTs[sk]) || 0;
      const rReset = Number(rm.resetTs[sk]) || 0;
      const maxReset = Math.max(lReset, rReset);

      const la = ls.answers || {};
      const ra = rs.answers || {};
      const lf = ls.flags || {};
      const rf = rs.flags || {};

      const laTs = lm.ansTs[sk] || {};
      const raTs = rm.ansTs[sk] || {};
      const ldTs = lm.delTs[sk] || {};
      const rdTs = rm.delTs[sk] || {};
      const lfTs = lm.flagTs[sk] || {};
      const rfTs = rm.flagTs[sk] || {};
      const lfdTs = lm.flagDelTs[sk] || {};
      const rfdTs = rm.flagDelTs[sk] || {};

      const nextAns = {};
      const nextAnsTs = {};
      const nextDelTs = {};
      const allAnsIds = new Set([...Object.keys(la), ...Object.keys(ra), ...Object.keys(ldTs), ...Object.keys(rdTs)]);

      for (const qid of allAnsIds) {
        const lt = la[qid] !== undefined ? (Number(laTs[qid]) || lm.updatedAt || 1) : 0;
        const rt = ra[qid] !== undefined ? (Number(raTs[qid]) || rm.updatedAt || 1) : 0;
        const winAnsTs = Math.max(lt, rt);
        const winDelTs = Math.max(Number(ldTs[qid]) || 0, Number(rdTs[qid]) || 0, maxReset);

        if (winDelTs > winAnsTs) {
          if (winDelTs > 0) nextDelTs[qid] = winDelTs;
        } else if (winAnsTs > 0) {
          nextAns[qid] = rt > lt ? ra[qid] : la[qid];
          nextAnsTs[qid] = winAnsTs;
        }
      }

      const nextFlags = {};
      const nextFlagTs = {};
      const nextFlagDelTs = {};
      const allFlagIds = new Set([...Object.keys(lf), ...Object.keys(rf), ...Object.keys(lfdTs), ...Object.keys(rfdTs)]);

      for (const qid of allFlagIds) {
        const lt = lf[qid] ? (Number(lfTs[qid]) || lm.updatedAt || 1) : 0;
        const rt = rf[qid] ? (Number(rfTs[qid]) || rm.updatedAt || 1) : 0;
        const winFlagTs = Math.max(lt, rt);
        const winFlagDelTs = Math.max(Number(lfdTs[qid]) || 0, Number(rfdTs[qid]) || 0, maxReset);
        if (winFlagDelTs > winFlagTs) {
          if (winFlagDelTs > 0) nextFlagDelTs[qid] = winFlagDelTs;
        } else if (winFlagTs > 0) {
          nextFlags[qid] = true;
          nextFlagTs[qid] = winFlagTs;
        }
      }

      const lSetTs = Number(lm.setTs[sk]) || lm.updatedAt || 0;
      const rSetTs = Number(rm.setTs[sk]) || rm.updatedAt || 0;
      const baseSet = rSetTs > lSetTs ? rs : ls;
      const elapsedSec = Object.keys(nextAns).length === 0 && maxReset > 0
        ? 0
        : Math.max(Number(ls.elapsedSec) || 0, Number(rs.elapsedSec) || 0);

      mergedApp.sets[sk] = {
        ...baseSet,
        order: Array.isArray(ls.order) && ls.order.length ? ls.order : (rs.order || []),
        answers: nextAns,
        flags: nextFlags,
        elapsedSec
      };

      mergedMeta.ansTs[sk] = nextAnsTs;
      mergedMeta.delTs[sk] = nextDelTs;
      mergedMeta.resetTs[sk] = maxReset;
      mergedMeta.flagTs[sk] = nextFlagTs;
      mergedMeta.flagDelTs[sk] = nextFlagDelTs;
      mergedMeta.setTs[sk] = Math.max(lSetTs, rSetTs);
    }

    return { app: mergedApp, meta: mergedMeta };
  }

  // Expose merge helper for automated unit tests if needed
  window.__AGY_SYNC_TEST_API__ = { mergeExamData, updateMetaFromDiff, meaningfulFingerprint, answersFlagsFingerprint };

  // Inject compact styling for sync button/status bar
  function injectSyncStyles() {
    if (document.getElementById("agySyncStyle")) return;
    const style = document.createElement("style");
    style.id = "agySyncStyle";
    style.textContent = [
      ".agy-sync-wrap { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }",
      ".agy-sync-btn { display: inline-flex; align-items: center; gap: 5px; font-family: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; }",
      ".agy-sync-btn.is-signed { border-color: var(--ok-border, #22c55e) !important; background: var(--ok-bg, #f0fdf4) !important; color: var(--ok, #15803d) !important; }",
      ".agy-sync-btn.is-busy { opacity: 0.75; }",
      ".agy-sync-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex-shrink: 0; }",
      ".agy-sync-toast { position: fixed; right: 14px; bottom: 14px; z-index: 9999; max-width: 340px; padding: 10px 13px; border-radius: 10px; border: 1px solid var(--border, #cbd5e1); background: var(--surface, #fff); color: var(--text, #0f172a); box-shadow: 0 6px 20px rgba(0,0,0,0.18); font-size: 12.5px; display: flex; align-items: center; gap: 8px; line-height: 1.4; }",
      ".agy-sync-toast button { padding: 4px 8px; font-size: 11.5px; border-radius: 6px; }",
      "@media (max-width: 920px), (max-height: 540px) { .agy-sync-btn { font-size: 11px; padding: 3.5px 7px; } }"
    ].join("\n");
    document.head.appendChild(style);
  }

  let toastTimer = null;
  function showToast(message, actionLabel, onAction, autoHideMs) {
    const old = document.getElementById("agySyncToast");
    if (old) old.remove();
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }

    const div = document.createElement("div");
    div.id = "agySyncToast";
    div.className = "agy-sync-toast";
    div.setAttribute("role", "status");

    const span = document.createElement("span");
    span.textContent = message;
    div.appendChild(span);

    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary";
      btn.textContent = actionLabel;
      btn.addEventListener("click", () => {
        div.remove();
        onAction();
      });
      div.appendChild(btn);
    }

    document.body.appendChild(div);
    if (autoHideMs > 0) {
      toastTimer = setTimeout(() => { if (div.parentNode) div.remove(); }, autoHideMs);
    }
  }

  // Mount sync UI button cleanly in hub or exam page
  function createSyncButton() {
    injectSyncStyles();
    const wrap = document.createElement("span");
    wrap.className = "agy-sync-wrap";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "btnCloudSync";
    btn.className = isExamPage ? "agy-sync-btn" : "btn agy-sync-btn";
    btn.textContent = "Đồng bộ Google";
    btn.title = "Đăng nhập Google để đồng bộ tiến độ giữa điện thoại và máy tính";
    wrap.appendChild(btn);

    if (isExamPage) {
      const actions = document.querySelector(".actions");
      if (actions) actions.appendChild(wrap);
    } else {
      const slot = document.getElementById("hubSyncSlot") || document.querySelector(".top-tools");
      if (slot) slot.appendChild(wrap);
    }
    return btn;
  }

  function shortUserLabel(user) {
    if (!user) return "";
    if (user.email) return user.email.split("@")[0].slice(0, 14);
    if (user.displayName) return user.displayName.slice(0, 14);
    return "Tài khoản";
  }

  function isLikelyInAppBrowser() {
    const ua = navigator.userAgent || "";
    return /Zalo|FBAN|FBAV|Instagram|Line\/|MicroMessenger/i.test(ua);
  }

  function readLocalWithFallback(storeKey, prevKeys) {
    const direct = safeParse(lsGet(storeKey));
    if (direct && direct.sets) return direct;
    if (Array.isArray(prevKeys)) {
      for (const k of prevKeys) {
        const p = safeParse(lsGet(k));
        if (p && p.sets) return p;
      }
    }
    return null;
  }

  async function initCloudSync() {
    const btn = createSyncButton();
    if (!btn) return;

    let fbApp, fbAuth, fbFs;
    try {
      [fbApp, fbAuth, fbFs] = await Promise.all([
        import(`${FB_CDN}/firebase-app.js`),
        import(`${FB_CDN}/firebase-auth.js`),
        import(`${FB_CDN}/firebase-firestore.js`)
      ]);
    } catch (_) {
      btn.textContent = "Ngoại tuyến";
      btn.disabled = true;
      btn.title = "Không tải được dịch vụ đồng bộ (đang ngoại tuyến) — bài làm vẫn lưu cục bộ trên máy.";
      return;
    }

    const app = fbApp.getApps().length ? fbApp.getApps()[0] : fbApp.initializeApp(FIREBASE_CONFIG);
    const auth = fbAuth.getAuth(app);
    const db = fbFs.getFirestore(app);
    const provider = new fbAuth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    // Handle redirect sign-in result if popup fell back to redirect
    fbAuth.getRedirectResult(auth).catch((err) => {
      if (err && err.code && err.code !== "auth/no-auth-event") {
        showToast(`Đăng nhập chưa thành công (${err.code}).`, null, null, 5000);
      }
    });

    let currentUser = null;
    let activeUnsubs = [];
    let pageLoadMs = Date.now();
    let lastLocalApp = isExamPage ? readLocalWithFallback(pageMeta.storeKey, pageMeta.prevStoreKeys) : null;
    let lastPushedFp = "";
    let debounceTimer = null;
    let isInternalWrite = false;
    let syncStatus = "idle"; // idle | syncing | synced | err

    function updateButtonUi() {
      btn.classList.remove("is-signed", "is-busy");
      if (!currentUser) {
        btn.innerHTML = "&#9729; Đồng bộ Google";
        btn.title = "Đăng nhập Google để đồng bộ tiến độ giữa điện thoại và laptop";
        return;
      }
      const who = shortUserLabel(currentUser);
      btn.classList.add("is-signed");
      if (syncStatus === "syncing") {
        btn.classList.add("is-busy");
        btn.innerHTML = `<span class="agy-sync-dot"></span>Đang đồng bộ...`;
      } else if (syncStatus === "err") {
        btn.classList.remove("is-signed");
        btn.textContent = `Lỗi đồng bộ (${who})`;
      } else {
        btn.innerHTML = `<span class="agy-sync-dot"></span>${isExamPage ? "Đã đồng bộ" : `Đã đồng bộ · ${who}`}`;
      }
      btn.title = `Đang đồng bộ bằng ${currentUser.email || who}. Bấm để đăng xuất.`;
    }

    async function pushStoreKey(user, storeKey, appData, metaData) {
      if (!user || !storeKey || !appData || !appData.sets) return;
      const fp = meaningfulFingerprint(appData);
      if (isExamPage && fp === lastPushedFp) return;

      syncStatus = "syncing";
      updateButtonUi();
      try {
        const ref = fbFs.doc(db, "users", user.uid, "examProgress", storeKey);
        await fbFs.setDoc(ref, {
          storeKey,
          app: appData,
          meta: metaData,
          updatedAt: Date.now()
        });
        if (isExamPage) lastPushedFp = fp;
        syncStatus = "synced";
        updateButtonUi();
      } catch (err) {
        syncStatus = "err";
        updateButtonUi();
        showToast(`Chưa lưu được lên đám mây (${err && err.code ? err.code : "lỗi mạng"}). Dữ liệu vẫn lưu cục bộ.`, null, null, 5000);
      }
    }

    function applyMergedExamToLocal(storeKey, mergedApp, mergedMeta) {
      isInternalWrite = true;
      try {
        lsSet(storeKey, JSON.stringify(mergedApp));
        writeMeta(storeKey, mergedMeta);
      } finally {
        isInternalWrite = false;
      }
    }

    function handleExamSnapshot(user, storeKey, snapData) {
      const localNow = readLocalWithFallback(storeKey, pageMeta.prevStoreKeys);
      const localMeta = readMeta(storeKey);
      const remoteApp = snapData && snapData.app ? snapData.app : null;
      const remoteMeta = snapData && snapData.meta ? snapData.meta : { updatedAt: (snapData && snapData.updatedAt) || 0 };

      if (!remoteApp) {
        // Cloud empty — seed cloud with local progress if any answers exist
        if (localNow && answersFlagsFingerprint(localNow)) {
          const seededMeta = seedMetaTimestamps(localNow, localMeta, Date.now());
          writeMeta(storeKey, seededMeta);
          pushStoreKey(user, storeKey, localNow, seededMeta);
        } else {
          syncStatus = "synced";
          updateButtonUi();
        }
        return;
      }

      const beforeLocalFp = answersFlagsFingerprint(localNow);
      const beforeRemoteFp = answersFlagsFingerprint(remoteApp);
      const merged = mergeExamData(localNow, localMeta, remoteApp, remoteMeta);
      if (!merged) return;

      const afterFp = answersFlagsFingerprint(merged.app);
      lastLocalApp = merged.app;
      applyMergedExamToLocal(storeKey, merged.app, merged.meta);

      // Push back if merged result has local answers that remote didn't have yet
      if (afterFp !== beforeRemoteFp) {
        pushStoreKey(user, storeKey, merged.app, merged.meta);
      } else {
        lastPushedFp = meaningfulFingerprint(merged.app);
        syncStatus = "synced";
        updateButtonUi();
      }

      // If remote brought visible changes that the current in-memory exam page hasn't rendered yet:
      if (afterFp !== beforeLocalFp) {
        const reloadGuardKey = `agy_sync_fp_${storeKey}`;
        const lastReloadedFp = sessionStorage.getItem(reloadGuardKey);
        const withinInitialWindow = (Date.now() - pageLoadMs) < 6000;
        if (lastReloadedFp !== afterFp && (withinInitialWindow || document.hidden)) {
          sessionStorage.setItem(reloadGuardKey, afterFp);
          location.reload();
        } else {
          showToast(
            "Đã đồng bộ tiến độ mới từ thiết bị khác.",
            "Tải lại ngay",
            () => location.reload(),
            0
          );
        }
      }
    }

    function attachExamSync(user) {
      const storeKey = pageMeta.storeKey;
      syncStatus = "syncing";
      updateButtonUi();
      const ref = fbFs.doc(db, "users", user.uid, "examProgress", storeKey);
      const unsub = fbFs.onSnapshot(ref, (snap) => {
        handleExamSnapshot(user, storeKey, snap.exists() ? snap.data() : null);
      }, (err) => {
        syncStatus = "err";
        updateButtonUi();
        if (err && err.code) {
          showToast(`Lỗi đọc dữ liệu đồng bộ (${err.code}).`, null, null, 5000);
        }
      });
      activeUnsubs.push(unsub);
    }

    function attachHubSync(user) {
      syncStatus = "syncing";
      updateButtonUi();
      const colRef = fbFs.collection(db, "users", user.uid, "examProgress");
      const unsub = fbFs.onSnapshot(colRef, (qs) => {
        const remoteMap = new Map();
        qs.forEach((docSnap) => {
          remoteMap.set(docSnap.id, docSnap.data());
        });

        const catalog = typeof window.__HUB_GET_CATALOG__ === "function" ? window.__HUB_GET_CATALOG__() : null;
        const docs = [];
        if (catalog && Array.isArray(catalog.subjects)) {
          for (const subj of catalog.subjects) {
            for (const d of subj.docs || []) {
              if (d && d.storeKey) docs.push(d);
            }
          }
        }

        let anyLocalChanged = false;
        const toPush = [];

        for (const d of docs) {
          const sk = d.storeKey;
          const localNow = readLocalWithFallback(sk, d.prevStoreKeys);
          const localMeta = readMeta(sk);
          const remoteDoc = remoteMap.get(sk);
          const remoteApp = remoteDoc && remoteDoc.app ? remoteDoc.app : null;
          const remoteMeta = remoteDoc && remoteDoc.meta ? remoteDoc.meta : { updatedAt: (remoteDoc && remoteDoc.updatedAt) || 0 };

          if (!remoteApp && localNow) {
            const hasAny = Object.values(localNow.sets || {}).some((s) => s && s.answers && Object.keys(s.answers).length > 0);
            if (hasAny) {
              const seeded = seedMetaTimestamps(localNow, localMeta, Date.now());
              writeMeta(sk, seeded);
              toPush.push({ sk, app: localNow, meta: seeded });
            }
            continue;
          }
          if (!remoteApp) continue;

          const beforeLocalFp = answersFlagsFingerprint(localNow);
          const beforeRemoteFp = answersFlagsFingerprint(remoteApp);
          const merged = mergeExamData(localNow, localMeta, remoteApp, remoteMeta);
          if (!merged) continue;

          const afterFp = answersFlagsFingerprint(merged.app);
          if (afterFp !== beforeLocalFp || !lsGet(sk)) {
            applyMergedExamToLocal(sk, merged.app, merged.meta);
            anyLocalChanged = true;
          }
          if (afterFp !== beforeRemoteFp) {
            toPush.push({ sk, app: merged.app, meta: merged.meta });
          }
        }

        if (anyLocalChanged) {
          window.dispatchEvent(new CustomEvent("agy-hub-sync"));
        }

        if (toPush.length > 0) {
          Promise.all(toPush.map((item) => pushStoreKey(user, item.sk, item.app, item.meta)))
            .then(() => {
              syncStatus = "synced";
              updateButtonUi();
            })
            .catch(() => {});
        } else {
          syncStatus = "synced";
          updateButtonUi();
        }
      }, (err) => {
        syncStatus = "err";
        updateButtonUi();
        if (err && err.code) {
          showToast(`Lỗi đồng bộ trang chủ (${err.code}).`, null, null, 5000);
        }
      });
      activeUnsubs.push(unsub);
    }

    // Hook localStorage.setItem on exam pages so every answer/flag/reset triggers smart debounced sync
    if (isExamPage) {
      const targetKey = pageMeta.storeKey;
      Storage.prototype.setItem = function (key, value) {
        rawSetItem.call(this, key, value);
        if (this !== localStorage || isInternalWrite || key !== targetKey) return;

        const nextApp = safeParse(value);
        if (!nextApp || !nextApp.sets) return;

        const prevFp = meaningfulFingerprint(lastLocalApp);
        const nextFp = meaningfulFingerprint(nextApp);
        if (prevFp === nextFp) {
          lastLocalApp = nextApp;
          return;
        }

        const now = Date.now();
        const prevMeta = readMeta(targetKey);
        const nextMeta = updateMetaFromDiff(prevMeta, lastLocalApp, nextApp, now);
        writeMeta(targetKey, nextMeta);
        lastLocalApp = nextApp;

        if (!currentUser) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          const latest = safeParse(lsGet(targetKey));
          const latestMeta = readMeta(targetKey);
          if (latest && currentUser) {
            pushStoreKey(currentUser, targetKey, latest, latestMeta);
          }
        }, DEBOUNCE_MS);
      };

      // Flush pending debounced save when leaving or hiding tab (e.g. switching from phone to laptop)
      const flushNow = () => {
        if (!debounceTimer || !currentUser) return;
        clearTimeout(debounceTimer);
        debounceTimer = null;
        const latest = safeParse(lsGet(targetKey));
        const latestMeta = readMeta(targetKey);
        if (latest) pushStoreKey(currentUser, targetKey, latest, latestMeta);
      };
      window.addEventListener("pagehide", flushNow);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flushNow();
      });
    }

    btn.addEventListener("click", async () => {
      if (currentUser) {
        const email = currentUser.email || shortUserLabel(currentUser);
        if (!confirm(`Đang đồng bộ bằng tài khoản ${email}.\nBạn có muốn đăng xuất đồng bộ trên thiết bị này không?\n(Tiến độ đã lưu trên máy vẫn giữ nguyên.)`)) {
          return;
        }
        try {
          await fbAuth.signOut(auth);
          showToast("Đã đăng xuất đồng bộ. Bài làm vẫn lưu cục bộ trên máy.", null, null, 3500);
        } catch (_) {}
        return;
      }

      if (isLikelyInAppBrowser()) {
        showToast("Trình duyệt trong Zalo/Messenger hay chặn đăng nhập Google. Hãy bấm dấu 3 chấm → Mở bằng Chrome/Safari nhé!", null, null, 7000);
      }

      syncStatus = "syncing";
      updateButtonUi();
      try {
        await fbAuth.signInWithPopup(auth, provider);
      } catch (err) {
        const code = err && err.code ? err.code : "";
        if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
          try {
            await fbAuth.signInWithRedirect(auth, provider);
            return;
          } catch (_) {}
        }
        syncStatus = "idle";
        updateButtonUi();
        if (code && code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
          showToast(`Không đăng nhập được (${code}). Hãy thử mở bằng Chrome/Safari.`, null, null, 6000);
        }
      }
    });

    fbAuth.onAuthStateChanged(auth, (user) => {
      for (const u of activeUnsubs) { try { u(); } catch (_) {} }
      activeUnsubs = [];
      currentUser = user || null;
      syncStatus = user ? "syncing" : "idle";
      updateButtonUi();

      if (!user) return;
      if (isExamPage) {
        attachExamSync(user);
      } else {
        attachHubSync(user);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initCloudSync);
  } else {
    initCloudSync();
  }
})();
