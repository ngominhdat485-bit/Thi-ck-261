/*
 * Donate QR Modal for Exam Hub (works on both Hub home page & Subject exam pages, online or file://)
 */
(function () {
  "use strict";

  const pageMeta = window.__EXAM_HUB_META__ || { mode: "hub" };
  const isExamPage = pageMeta.mode === "exam";
  const QR_SRC = isExamPage ? "../../assets/donate-qr.jpg" : "./assets/donate-qr.jpg";
  const QR_DOWNLOAD_NAME = "VietQR-Ung-Ho-Ngo-Minh-Dat.jpg";

  function injectDonateStyles() {
    if (document.getElementById("agyDonateStyle")) return;
    const style = document.createElement("style");
    style.id = "agyDonateStyle";
    style.textContent = [
      ".agy-dn-backdrop { position: fixed; inset: 0; z-index: 10010; background: rgba(15, 23, 42, 0.6); display: flex; align-items: center; justify-content: center; padding: 14px; }",
      ".agy-dn-modal { width: 100%; max-width: 380px; max-height: 92dvh; overflow-y: auto; background: var(--surface, #ffffff); color: var(--text, #0f172a); border: 1px solid var(--border, #cbd5e1); border-radius: 14px; padding: 18px 18px 16px; box-shadow: 0 14px 36px rgba(0,0,0,0.28); font-family: inherit; text-align: center; }",
      ".agy-dn-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; text-align: left; }",
      ".agy-dn-head h3 { margin: 0; font-size: 15.5px; font-weight: 800; line-height: 1.3; display: inline-flex; align-items: center; gap: 6px; }",
      ".agy-dn-close { border: 1px solid var(--border, #cbd5e1); background: var(--surface-2, #f8fafc); color: var(--muted, #475569); border-radius: 7px; padding: 3px 9px; font-size: 14px; font-weight: 700; cursor: pointer; }",
      ".agy-dn-desc { margin: 0 0 12px; font-size: 12.8px; color: var(--muted, #475569); line-height: 1.5; text-align: left; }",
      ".agy-dn-qr-wrap { background: #fdf0f5; border: 1px solid var(--border, #cbd5e1); border-radius: 12px; padding: 8px; display: inline-block; max-width: 100%; margin-bottom: 10px; }",
      ".agy-dn-qr-wrap img { display: block; width: 260px; max-width: 100%; height: auto; border-radius: 8px; margin: 0 auto; }",
      ".agy-dn-meta { font-size: 12.5px; font-weight: 700; color: var(--text, #0f172a); margin-bottom: 2px; }",
      ".agy-dn-sub { font-size: 11.8px; color: var(--muted, #475569); margin-bottom: 12px; }",
      ".agy-dn-actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }",
      ".agy-dn-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: 1 1 0; min-height: 38px; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--border, #cbd5e1); background: var(--surface-2, #f8fafc); color: var(--text, #0f172a); font-family: inherit; font-size: 13px; font-weight: 700; text-decoration: none; cursor: pointer; }",
      ".agy-dn-btn:hover { border-color: var(--primary, #1d4ed8); }",
      ".agy-dn-btn-pri { background: var(--primary, #1d4ed8) !important; border-color: var(--primary, #1d4ed8) !important; color: #ffffff !important; }",
      "[data-theme='dark'] .agy-dn-btn-pri { color: #0b1220 !important; }"
    ].join("\n");
    document.head.appendChild(style);
  }

  function closeDonateModal() {
    const el = document.getElementById("agyDonateModal");
    if (el) el.remove();
  }

  function openDonateModal() {
    injectDonateStyles();
    closeDonateModal();

    const backdrop = document.createElement("div");
    backdrop.id = "agyDonateModal";
    backdrop.className = "agy-dn-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", "Ủng hộ tác giả");

    const modal = document.createElement("div");
    modal.className = "agy-dn-modal";
    modal.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") e.stopPropagation();
    });

    const onKey = (e) => {
      if (e.key === "Escape") {
        closeDonateModal();
        document.removeEventListener("keydown", onKey);
      }
    };
    document.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        closeDonateModal();
        document.removeEventListener("keydown", onKey);
      }
    });

    modal.innerHTML = `
      <div class="agy-dn-head">
        <h3>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
          <span>Ủng hộ tác giả</span>
        </h3>
        <button type="button" class="agy-dn-close" id="agyDnClose" aria-label="Đóng">✕</button>
      </div>
      <p class="agy-dn-desc">Nếu bộ đề giúp bạn ôn thi nhẹ nhàng hơn, bạn có thể mời tác giả một ly cà phê để có thêm động lực biên soạn đề cho các đợt thi tới. Cảm ơn bạn rất nhiều!</p>
      <div class="agy-dn-qr-wrap">
        <img src="${QR_SRC}" alt="Mã VietQR ủng hộ NGO MINH DAT" />
      </div>
      <div class="agy-dn-meta">NGO MINH DAT</div>
      <div class="agy-dn-sub">VietQR · Napas 247 · Quét trực tiếp bằng app ngân hàng</div>
      <div class="agy-dn-actions">
        <a class="agy-dn-btn agy-dn-btn-pri" href="${QR_SRC}" download="${QR_DOWNLOAD_NAME}">Tải ảnh mã QR</a>
        <button type="button" class="agy-dn-btn" id="agyDnDone">Đóng</button>
      </div>
    `;

    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    const closeAll = () => {
      closeDonateModal();
      document.removeEventListener("keydown", onKey);
    };
    modal.querySelector("#agyDnClose").addEventListener("click", closeAll);
    modal.querySelector("#agyDnDone").addEventListener("click", closeAll);
  }

  document.addEventListener("click", (e) => {
    const trigger = e.target && e.target.closest ? e.target.closest("[data-agy-donate]") : null;
    if (!trigger) return;
    e.preventDefault();
    openDonateModal();
  });

  window.__AGY_OPEN_DONATE__ = openDonateModal;
})();
