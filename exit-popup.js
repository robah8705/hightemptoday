// HighTempToday exit-intent popup — "Before You Go"
// Self-contained: injects its own styles and DOM. One script tag before </body>.
// Design: approved by Robert in the main chat, Dec 5, 2026 (flat dark card,
// brand orange #ff4d1c, no gradient, no emoji). DRAFT — not yet on any page.
//
// ── Trigger measurables (proposed Dec 5, 2026 — Robert to approve) ──────────
// Desktop: the popup arms after ARM_MS on the page. It fires when the cursor
//   leaves the document through the TOP edge with real upward speed — the
//   velocity of the final approach (sampled over the last VEL_WINDOW_MS of
//   mousemove) must exceed VEL_MIN px/ms, or the cursor must already be
//   inside the top TOP_ZONE px when it exits.
// Mobile: OFF — Robert's ruling Dec 5, 2026 (ship desktop-only). The scroll
//   trigger below is built but parked behind MOBILE_TRIGGER; while off, touch
//   devices never see the popup. (Its design: arm after ARM_MS_MOBILE and
//   DEPTH_MIN scrolled; fire when a fast upward scroll lands at the top.)
// Frequency: at most once per SNOOZE_DAYS per visitor (localStorage), and
//   never twice in one session. Any close — X, backdrop, Esc, or clicking a
//   link — starts the snooze. It will not stack on the Instagram modal: if
//   #igOverlay is open when the trigger fires, it skips that session.
// Preview: append ?exitpopup=1 to any page URL to force it open (review/QA).
(function () {
  "use strict";

  var ARM_MS = 20000;          // desktop: minimum time on page before arming
  var VEL_MIN = 0.4;           // px per ms, upward, over the final approach
  var VEL_WINDOW_MS = 120;     // sampling window for that velocity
  var TOP_ZONE = 140;          // px from the top — "already heading out" zone
  var ARM_MS_MOBILE = 45000;   // mobile: minimum time on page before arming
  var DEPTH_MIN = 0.55;        // mobile: fraction of the page scrolled first
  var VEL_SCROLL = 0.8;        // mobile: upward scroll velocity, px per ms
  var TOP_PX = 40;             // mobile: must land within this of the top
  var SNOOZE_DAYS = 30;
  var MOBILE_TRIGGER = false;  // Robert, Dec 5, 2026: desktop-only
  var LS_KEY = "htt_exit_snooze_until";
  var SS_KEY = "htt_exit_done";

  var LINKS = [
    { title: "City Command Center", href: "pro.html",
      desc: "Every city gets its own command center — live brackets, model projections, and the market on one screen." },
    { title: "The Settled Tape", href: "settled-tape.html",
      desc: "Every settled market, graded in public. Winners and losers — nothing hidden." },
    { title: "The Climate Record", href: "climate-record.html",
      desc: "133,000+ official daily highs back to 2011. Pick a city and a date, see what history says." },
    { title: "The Hourly Index", href: "index-board.html",
      desc: "The HighTempToday Index, updated hourly — where each city's temperature is tracking right now. Not the settlement print." }
  ];

  function snoozed() {
    try {
      if (sessionStorage.getItem(SS_KEY)) return true;
      var until = parseInt(localStorage.getItem(LS_KEY) || "0", 10);
      return until && Date.now() < until;
    } catch (e) { return false; }
  }
  function dismiss() {
    try {
      sessionStorage.setItem(SS_KEY, "1");
      localStorage.setItem(LS_KEY, String(Date.now() + SNOOZE_DAYS * 86400e3));
    } catch (e) { }
  }

  var shown = false;
  function show() {
    if (shown || snoozed()) return;
    var ig = document.getElementById("igOverlay");
    if (ig && getComputedStyle(ig).display !== "none" && getComputedStyle(ig).visibility !== "hidden") {
      try { sessionStorage.setItem(SS_KEY, "1"); } catch (e) { }
      return; // never stack on the Instagram modal — skip this session
    }
    shown = true;

    var css = document.createElement("style");
    css.textContent =
      ".htt-exit-backdrop{position:fixed;inset:0;background:rgba(4,4,8,.68);z-index:4000;display:flex;align-items:center;justify-content:center;padding:16px;animation:httExitFade .16s ease-out}" +
      ".htt-exit-card{position:relative;width:min(520px,100%);background:#111118;border:1px solid #1e1e2e;border-radius:14px;padding:26px 26px 14px;color:#e8e8f0;box-shadow:0 24px 60px rgba(0,0,0,.55);animation:httExitUp .18s ease-out}" +
      ".htt-exit-kicker{font-family:'DM Mono',ui-monospace,monospace;font-size:11px;letter-spacing:2.5px;color:#ff4d1c;margin:0 0 8px}" +
      ".htt-exit-h{font-family:'Bebas Neue',sans-serif;font-size:36px;line-height:1.05;letter-spacing:.5px;margin:0 0 6px;font-weight:400}" +
      ".htt-exit-free{color:#ff4d1c;font-size:15px;margin:0 0 10px}" +
      ".htt-exit-row{display:block;text-decoration:none;padding:12px 10px;border-top:1px solid #1e1e2e;border-radius:8px}" +
      ".htt-exit-row:hover{background:#16161f}" +
      ".htt-exit-row .t{display:block;font-size:15px;font-weight:600;color:#e8e8f0}" +
      ".htt-exit-row:hover .t{color:#ff4d1c}" +
      ".htt-exit-row .t .arr{float:right;color:#6b6b80;font-weight:400}" +
      ".htt-exit-row .d{display:block;font-size:13px;line-height:1.45;color:#6b6b80;margin-top:2px}" +
      ".htt-exit-x{position:absolute;top:10px;right:12px;background:none;border:0;color:#6b6b80;font-size:20px;line-height:1;cursor:pointer;padding:6px}" +
      ".htt-exit-x:hover{color:#e8e8f0}" +
      "@keyframes httExitFade{from{opacity:0}to{opacity:1}}" +
      "@keyframes httExitUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}";
    document.head.appendChild(css);

    var back = document.createElement("div");
    back.className = "htt-exit-backdrop";
    var rows = LINKS.map(function (l) {
      return '<a class="htt-exit-row" href="' + l.href + '"><span class="t">' + l.title +
        '<span class="arr">&rarr;</span></span><span class="d">' + l.desc + "</span></a>";
    }).join("");
    back.innerHTML =
      '<div class="htt-exit-card" role="dialog" aria-modal="true" aria-label="Before you go">' +
      '<button class="htt-exit-x" aria-label="Close">&times;</button>' +
      '<p class="htt-exit-kicker">BEFORE YOU GO</p>' +
      '<h2 class="htt-exit-h">The good stuff is deeper in.</h2>' +
      '<p class="htt-exit-free">All of it free — and staying that way for a while.</p>' +
      rows +
      "</div>";
    document.body.appendChild(back);

    function close() {
      dismiss();
      back.remove();
      document.removeEventListener("keydown", onKey, true);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    back.addEventListener("mousedown", function (e) { if (e.target === back) close(); });
    back.querySelector(".htt-exit-x").addEventListener("click", close);
    back.querySelectorAll(".htt-exit-row").forEach(function (a) {
      a.addEventListener("click", dismiss);
    });
    document.addEventListener("keydown", onKey, true);
    var x = back.querySelector(".htt-exit-x");
    if (x) x.focus();
  }

  // Review / QA override
  if (/[?&#]exitpopup=1/.test(location.href)) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show);
    else show();
    return;
  }
  if (snoozed()) return;

  var isTouch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  var t0 = Date.now();

  if (!isTouch) {
    var samples = [];
    document.addEventListener("mousemove", function (e) {
      var now = Date.now();
      samples.push({ t: now, y: e.clientY });
      while (samples.length && now - samples[0].t > VEL_WINDOW_MS) samples.shift();
    }, { passive: true });
    document.addEventListener("mouseout", function (e) {
      if (shown || e.relatedTarget || e.clientY > 0) return;
      if (Date.now() - t0 < ARM_MS) return;
      var vy = null;
      if (samples.length >= 2) {
        var a = samples[0], b = samples[samples.length - 1];
        if (b.t > a.t) vy = (b.y - a.y) / (b.t - a.t);
      }
      var lastY = samples.length ? samples[samples.length - 1].y : null;
      var fastUp = vy != null && vy <= -VEL_MIN;
      var inTopZone = lastY != null && lastY <= TOP_ZONE;
      if (fastUp || inTopZone) show();
    });
  } else if (MOBILE_TRIGGER) {
    var maxDepth = 0, ssamples = [];
    document.addEventListener("scroll", function () {
      var now = Date.now();
      var y = window.scrollY || 0;
      var h = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      if (y / h > maxDepth) maxDepth = y / h;
      ssamples.push({ t: now, y: y });
      while (ssamples.length && now - ssamples[0].t > 150) ssamples.shift();
      if (shown || Date.now() - t0 < ARM_MS_MOBILE) return;
      if (maxDepth < DEPTH_MIN || y > TOP_PX) return;
      if (ssamples.length >= 2) {
        var a = ssamples[0], b = ssamples[ssamples.length - 1];
        if (b.t > a.t && (b.y - a.y) / (b.t - a.t) <= -VEL_SCROLL) show();
      }
    }, { passive: true });
  }
})();
