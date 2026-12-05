/* Firefox Trackpad trackpad overlay
 * Injected into jlesage/docker-baseimage-gui noVNC 1.7.x (jlesage/firefox).
 * Drives UI.rfb relatively from iPhone Safari touch events.
 *
 * RFB access (jlesage rootfs/opt/noVNC/app/ui.js):
 *   UI.connect() does UI.rfb = new RFB(#noVNC_container, url, ...)
 *   UI is an ES module, so 90-trackpad-overlay.sh patches index.html:
 *     window.UI = UI; UI.start();
 * Pointer: noVNC 1.7 has no public sendPointerEvent. Equivalent is
 *   rfb._sendMouse(canvasX, canvasY, mask) which calls
 *   RFB.messages.pointerEvent(sock, display.absX(x), display.absY(y), mask)
 *   Coordinates to _sendMouse are canvas CSS pixels; absX/absY apply scale.
 * Keys: rfb.sendKey(keysym, code, down?)  (omit down => down+up)
 * Clipboard: rfb.clipboardPasteFrom(text)
 *
 * v1.3.0: drive noVNC's fallback cursor canvas instead of a fake circle;
 * swallow opaque "Script error." so noVNC's error-handler banner stays closed.
 * v1.4.0: settings Cache section — hard reload, clear-site-cache key macro,
 * phone-side app reload; toast() accepts an optional duration.
 * v1.5.0: settings Page zoom section — Ctrl+− / Ctrl+0 / Ctrl+= to the remote
 * Firefox; panel stays open so the buttons can be tapped repeatedly.
 */

/* Capture-phase guards MUST run at parse time: this classic script executes
 * before deferred module scripts (app/error-handler.js, app/ui.js). */
(function ffpadErrorGuards() {
  "use strict";
  var warnedOpaque = false;

  function fromTrackpad(fn, stack) {
    fn = fn ? String(fn) : "";
    stack = stack ? String(stack) : "";
    return fn.indexOf("trackpad.js") !== -1 || stack.indexOf("trackpad.js") !== -1;
  }

  window.addEventListener(
    "error",
    function (ev) {
      try {
        var fn = ev && ev.filename;
        var stack = ev && ev.error && ev.error.stack;
        if (fromTrackpad(fn, stack)) {
          if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
          if (ev.preventDefault) ev.preventDefault();
          try {
            window.__ffpadLastError = (ev && ev.error) || ev;
            console.warn(
              "[ffpad] overlay error:",
              ev && ev.message,
              stack || (ev && ev.error)
            );
          } catch (e) {}
          return;
        }
        var msg = ev && ev.message != null ? String(ev.message) : "";
        var opaque =
          (msg === "Script error." || msg.indexOf("Script error") === 0) &&
          (!fn || ev.lineno === 0);
        if (opaque) {
          if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
          if (ev.preventDefault) ev.preventDefault();
          if (!warnedOpaque) {
            warnedOpaque = true;
            try {
              console.warn("[ffpad] swallowed opaque Script error.");
            } catch (e2) {}
          }
        }
      } catch (e3) {}
    },
    true
  );

  window.addEventListener(
    "unhandledrejection",
    function (ev) {
      try {
        var reason = ev && ev.reason;
        var stack = "";
        var msg = "";
        if (reason) {
          if (typeof reason === "string") {
            msg = reason;
          } else {
            msg = reason.message ? String(reason.message) : String(reason);
            stack = reason.stack ? String(reason.stack) : "";
          }
        }
        if (fromTrackpad(msg, stack) || fromTrackpad("", stack)) {
          if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
          if (ev.preventDefault) ev.preventDefault();
          try {
            window.__ffpadLastError = reason;
            console.warn("[ffpad] overlay rejection:", reason);
          } catch (e) {}
        }
      } catch (e2) {}
    },
    true
  );

  function bannerIsOpaqueScriptError(box) {
    if (!box || !box.classList || !box.classList.contains("noVNC_open")) return false;
    var msg = document.getElementById("noVNC_fallback_errormsg");
    if (!msg) return false;
    var text = (msg.textContent || "").replace(/^\s+|\s+$/g, "");
    if (text !== "Script error.") return false;
    var loc = msg.querySelector ? msg.querySelector(".noVNC_location") : null;
    var locText = loc ? (loc.textContent || "").replace(/^\s+|\s+$/g, "") : "";
    return !locText;
  }

  function dismissOpaqueBanner() {
    try {
      var box = document.getElementById("noVNC_fallback_error");
      if (!bannerIsOpaqueScriptError(box)) return;
      box.classList.remove("noVNC_open");
      var msg = document.getElementById("noVNC_fallback_errormsg");
      if (msg) msg.innerHTML = "";
    } catch (e) {}
  }

  function watchBanner() {
    var box = document.getElementById("noVNC_fallback_error");
    if (!box) return false;
    if (box._ffpadBannerMo) return true;
    try {
      var mo = new MutationObserver(function () {
        try {
          dismissOpaqueBanner();
        } catch (e) {}
      });
      mo.observe(box, {
        attributes: true,
        attributeFilter: ["class"],
        childList: true,
        subtree: true
      });
      box._ffpadBannerMo = mo;
      dismissOpaqueBanner();
      return true;
    } catch (e2) {
      return false;
    }
  }

  if (!watchBanner()) {
    if (document.addEventListener) {
      document.addEventListener("DOMContentLoaded", function () {
        watchBanner();
      });
    }
    setTimeout(function () {
      watchBanner();
    }, 0);
  }
})();

(function () {
  "use strict";

  var VERSION = "1.5.0";
  var LS_MODE = "ffpad.mode";
  var LS_SPEED = "ffpad.speed";
  var LS_TOOLBAR = "ffpad.toolbar";
  var LS_TOOLBAR_COLLAPSED = "ffpad.toolbarCollapsed";
  var LS_CTRLV = "ffpad.pasteCtrlV";
  var LS_ZOOM = "ffpad.zoom";
  var LS_REVERSE = "ffpad.reverseScroll";
  var LS_SCROLL = "ffpad.scrollSpeed";
  var LS_CLEAR_CACHE_MACRO = "ffpad.clearCacheMacro";

  function defaultClearCacheMacro() {
    return [
      { combo: ["ctrl", "shift", "Delete"] },
      { wait: 1500 },
      { key: "Return" },
      { wait: 1500 },
      { combo: ["ctrl", "shift", "r"] }
    ];
  }

  var CLEAR_CACHE_MACRO = defaultClearCacheMacro();

  var XK_BackSpace = 0xff08;
  var XK_Tab = 0xff09;
  var XK_Return = 0xff0d;
  var XK_Escape = 0xff1b;
  var XK_Home = 0xff50;
  var XK_Left = 0xff51;
  var XK_Up = 0xff52;
  var XK_Right = 0xff53;
  var XK_Down = 0xff54;
  var XK_Page_Up = 0xff55;
  var XK_Page_Down = 0xff56;
  var XK_End = 0xff57;
  var XK_Insert = 0xff63;
  var XK_Delete = 0xffff;
  var XK_Shift_L = 0xffe1;
  var XK_Control_L = 0xffe3;
  var XK_Alt_L = 0xffe9;
  var XK_Meta_L = 0xffe7;
  var XK_space = 0x0020;

  var BTN_LEFT = 1 << 0;
  var BTN_MIDDLE = 1 << 1;
  var BTN_RIGHT = 1 << 2;
  var BTN_WHEEL_UP = 1 << 3;
  var BTN_WHEEL_DOWN = 1 << 4;
  var BTN_WHEEL_LEFT = 1 << 5;
  var BTN_WHEEL_RIGHT = 1 << 6;

  var TAP_MOVE_PX = 12;
  var TAP_MAX_MS = 320;
  var DOUBLE_TAP_MS = 380;
  var DRAG_START_PX = 7;
  var PINCH_DIST_PX = 14;
  var SCROLL_PX = 10;
  var WHEEL_STEP_PX = 28;
  var DEFAULT_SCROLL_SPEED = 1.25;
  var KB_PAD = "________";

  var state = {
    booted: false,
    mode: "touch",
    speed: 1.25,
    scrollSpeed: DEFAULT_SCROLL_SPEED,
    reverseScroll: false,
    useCtrlV: true,
    cursor: { x: 0, y: 0 },
    cursorInited: false,
    fbW: 0,
    fbH: 0,
    buttonMask: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    kbOpen: false,
    lastValue: KB_PAD,
    fingers: {},
    fingerCount: 0,
    gesture: "idle",
    startDist: 0,
    startCx: 0,
    startCy: 0,
    lastCx: 0,
    lastCy: 0,
    lastDist: 0,
    accScrollX: 0,
    accScrollY: 0,
    scrollTravel: 0,
    lastTapAt: 0,
    tapArmedUntil: 0,
    awaitingHold: false,
    moved: false,
    toolbarDragging: false,
    toolbarCollapsed: false,
    toastTimer: 0,
    hookedRfb: null,
    canvasRO: null,
    watchedCanvas: null,
    windowBound: false,
    cursorHooked: null,
    cursorOrig: null,
    cursorMO: null,
    watchedCursorCanvas: null,
    syncingCursor: false,
    connectedAt: 0,
    fallbackTimer: 0,
    showFallbackArrow: false,
    pointerPrimed: false,
    clearCacheRunning: false,
    clearCachePromise: null
  };

  var els = {};

  function isTest() {
    return !!(window.FFPAD_TEST || /(?:\?|&)trackpad=1(?:&|$)/.test(location.search));
  }

  function isTouchDevice() {
    if (isTest()) return true;
    return (
      "ontouchstart" in window ||
      (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
      (window.matchMedia && matchMedia("(pointer: coarse)").matches)
    );
  }

  function now() {
    return Date.now();
  }

  function clamp(v, lo, hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
  }

  function hypot(x, y) {
    x = Number(x) || 0;
    y = Number(y) || 0;
    if (typeof Math.hypot === "function") return Math.hypot(x, y);
    return Math.sqrt(x * x + y * y);
  }

  function arrayFrom(x) {
    if (typeof Array.from === "function") {
      try {
        return Array.from(x || []);
      } catch (e) {}
    }
    var out = [];
    if (!x) return out;
    if (typeof x === "string") {
      for (var i = 0; i < x.length; i++) out.push(x.charAt(i));
      return out;
    }
    var n = x.length;
    if (n == null) return out;
    for (var j = 0; j < n; j++) out.push(x[j]);
    return out;
  }

  function safe(fn, label) {
    if (typeof fn !== "function") return fn;
    return function () {
      try {
        return fn.apply(this, arguments);
      } catch (err) {
        try {
          window.__ffpadLastError = err;
          console.warn(
            "[ffpad] " + (label || "handler") + ":",
            err && (err.stack || err.message || err)
          );
        } catch (e2) {}
      }
    };
  }

  function listen(target, type, fn, opts, label) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(type, safe(fn, label || type), opts);
  }

  function safeTimeout(fn, ms, label) {
    return setTimeout(safe(fn, label || "timer"), ms);
  }

  function safeRaf(fn, label) {
    if (typeof requestAnimationFrame === "function") {
      return requestAnimationFrame(safe(fn, label || "raf"));
    }
    return safeTimeout(fn, 16, label || "raf");
  }

  function qs(sel, root) {
    return (root || document).querySelector(sel);
  }

  function readLS(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function writeLS(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (e) {}
  }

  function stripReloadParam() {
    try {
      var search = location.search || "";
      if (search.indexOf("ffpad_reload") === -1) return;
      if (search.charAt(0) === "?") search = search.substring(1);
      var parts = search.split("&");
      var kept = [];
      var i;
      for (i = 0; i < parts.length; i++) {
        if (!parts[i]) continue;
        var raw = parts[i];
        var eq = raw.indexOf("=");
        var k = eq === -1 ? raw : raw.substring(0, eq);
        try {
          k = decodeURIComponent(k);
        } catch (e2) {}
        if (k === "ffpad_reload") continue;
        kept.push(parts[i]);
      }
      var next =
        location.pathname + (kept.length ? "?" + kept.join("&") : "") + (location.hash || "");
      if (history && typeof history.replaceState === "function") {
        history.replaceState(history.state, document.title || "", next);
      }
    } catch (e) {}
  }

  stripReloadParam();

  function isRfb(obj) {
    return !!(
      obj &&
      typeof obj.sendKey === "function" &&
      (typeof obj._sendMouse === "function" ||
        typeof obj.sendPointerEvent === "function")
    );
  }

  function getRFB() {
    if (window.UI && isRfb(window.UI.rfb)) return window.UI.rfb;
    if (isRfb(window.rfb)) return window.rfb;
    if (isRfb(window.__novnc_rfb)) return window.__novnc_rfb;
    return null;
  }

  function getCanvas(rfb) {
    if (rfb && rfb._canvas) return rfb._canvas;
    return qs("#noVNC_container canvas");
  }

  function officialFbSize(rfb) {
    rfb = rfb || getRFB();
    var w = 0;
    var h = 0;
    if (rfb) {
      if (rfb._fbWidth > 0) w = rfb._fbWidth;
      else if (rfb._display && rfb._display.width > 0) w = rfb._display.width;
      if (rfb._fbHeight > 0) h = rfb._fbHeight;
      else if (rfb._display && rfb._display.height > 0) h = rfb._display.height;
    }
    return { w: w, h: h };
  }

  function fbSize(rfb) {
    rfb = rfb || getRFB();
    var sz = officialFbSize(rfb);
    if (sz.w > 0 && sz.h > 0) return sz;
    var w = 0;
    var h = 0;
    if (rfb) {
      if (rfb._canvas && rfb._canvas.width > 0) w = rfb._canvas.width;
      if (rfb._canvas && rfb._canvas.height > 0) h = rfb._canvas.height;
    }
    return { w: w, h: h };
  }

  function rfbIsConnected(rfb) {
    if (!rfb) return false;
    var st = rfb._rfbConnectionState;
    if (st) return st === "connected";
    var sz = officialFbSize(rfb);
    return sz.w > 0 && sz.h > 0;
  }

  function displayScale(rfb) {
    if (rfb && rfb._display && typeof rfb._display.scale === "number" && rfb._display.scale > 0) {
      return rfb._display.scale;
    }
    var canvas = getCanvas(rfb);
    if (canvas && canvas.width) {
      var rect = canvas.getBoundingClientRect();
      if (rect.width > 0) return rect.width / canvas.width;
    }
    return 1;
  }

  function viewportLoc(rfb) {
    if (rfb && rfb._display && rfb._display._viewportLoc) {
      return rfb._display._viewportLoc;
    }
    return { x: 0, y: 0, w: 0, h: 0 };
  }

  function fbToCanvas(rfb, fbX, fbY) {
    var scale = displayScale(rfb);
    var vp = viewportLoc(rfb);
    return {
      x: (fbX - (vp.x || 0)) * scale,
      y: (fbY - (vp.y || 0)) * scale
    };
  }

  function clampCursorToFb(sz) {
    if (!(sz && sz.w > 0 && sz.h > 0)) return;
    state.cursor.x = clamp(Math.round(state.cursor.x), 0, sz.w - 1);
    state.cursor.y = clamp(Math.round(state.cursor.y), 0, sz.h - 1);
  }

  function centerCursorOnFb(sz, send) {
    if (!(sz && sz.w > 0 && sz.h > 0)) return false;
    var x = Math.floor(sz.w / 2);
    var y = Math.floor(sz.h / 2);
    state.cursor.x = x;
    state.cursor.y = y;
    state.cursorInited = true;
    state.fbW = sz.w;
    state.fbH = sz.h;
    if (send) sendPointer(x, y, state.buttonMask);
    else updateCursorDot();
    return true;
  }

  function hookRfbEvents(rfb) {
    if (!rfb || rfb === state.hookedRfb) return;
    state.hookedRfb = rfb;
    if (typeof rfb.addEventListener === "function") {
      rfb.addEventListener(
        "connect",
        safe(function () {
          syncFramebuffer("connect");
          if (state.mode === "trackpad" && state.cursorInited) {
            sendAtCursor(0);
            scheduleFallbackCheck();
          }
        }, "rfb-connect")
      );
      rfb.addEventListener(
        "disconnect",
        safe(function () {
          state.cursorInited = false;
          state.fbW = 0;
          state.fbH = 0;
          state.connectedAt = 0;
          state.pointerPrimed = false;
          state.showFallbackArrow = false;
          if (els.arrow) els.arrow.style.display = "none";
        }, "rfb-disconnect")
      );
    }
  }

  function watchCanvas(rfb) {
    var canvas = getCanvas(rfb);
    if (!canvas || canvas === state.watchedCanvas) return;
    state.watchedCanvas = canvas;
    if (typeof ResizeObserver === "function") {
      if (state.canvasRO) {
        try {
          state.canvasRO.disconnect();
        } catch (e) {}
      }
      state.canvasRO = new ResizeObserver(
        safe(function () {
          syncFramebuffer("canvas-resize");
        }, "canvas-ro")
      );
      try {
        state.canvasRO.observe(canvas);
      } catch (e) {}
    }
    listen(
      canvas,
      "resize",
      function () {
        syncFramebuffer("canvas-resize");
      },
      false,
      "canvas-resize"
    );
  }

  function syncFramebuffer(reason) {
    var rfb = getRFB();
    hookRfbEvents(rfb);
    watchCanvas(rfb);
    if (!rfbIsConnected(rfb)) return false;
    var sz = officialFbSize(rfb);
    if (!(sz.w > 0 && sz.h > 0)) return false;

    var prevW = state.fbW || 0;
    var prevH = state.fbH || 0;
    var sizeChanged = prevW !== sz.w || prevH !== sz.h;

    if (!state.connectedAt) {
      state.connectedAt = now();
      scheduleFallbackCheck();
    }

    if (!state.cursorInited) {
      state.cursor.x = Math.floor(sz.w / 2);
      state.cursor.y = Math.floor(sz.h / 2);
      state.cursorInited = true;
      if (state.mode === "trackpad") {
        sendPointer(state.cursor.x, state.cursor.y, 0);
        state.pointerPrimed = true;
      }
    } else if (sizeChanged) {
      var out =
        state.cursor.x < 0 ||
        state.cursor.y < 0 ||
        state.cursor.x > sz.w - 1 ||
        state.cursor.y > sz.h - 1;
      if (out || prevW <= 0 || prevH <= 0) {
        state.cursor.x = Math.floor(sz.w / 2);
        state.cursor.y = Math.floor(sz.h / 2);
      } else {
        clampCursorToFb(sz);
      }
    } else {
      clampCursorToFb(sz);
    }
    state.fbW = sz.w;
    state.fbH = sz.h;
    if (state.mode === "trackpad" && state.cursorInited && !state.pointerPrimed) {
      sendPointer(state.cursor.x, state.cursor.y, state.buttonMask || 0);
      state.pointerPrimed = true;
    }
    updateCursorDot();
    return true;
  }

  function ensureCursor(rfb) {
    syncFramebuffer("ensure");
  }

  function unicodeToKeysym(cp) {
    if (cp === 0x09) return XK_Tab;
    if (cp === 0x0a || cp === 0x0d) return XK_Return;
    if (cp === 0x08) return XK_BackSpace;
    if (cp === 0x1b) return XK_Escape;
    if (cp === 0x20) return XK_space;
    if (cp >= 0x20 && cp <= 0xff) return cp;
    return 0x01000000 + cp;
  }

  function keysymFromChar(ch) {
    if (!ch) return 0;
    var cp = 0;
    if (typeof ch.codePointAt === "function") cp = ch.codePointAt(0);
    else cp = ch.charCodeAt(0);
    return unicodeToKeysym(cp);
  }

  function accelerate(dx, dy, speed) {
    var mag = hypot(dx, dy);
    if (mag < 0.25) return { x: 0, y: 0 };
    var factor = speed * (1 + 0.11 * mag);
    if (factor > speed * 8) factor = speed * 8;
    return { x: dx * factor, y: dy * factor };
  }

  function sendPointer(fbX, fbY, mask) {
    var rfb = getRFB();
    if (!rfb) return false;
    var sz = officialFbSize(rfb);
    if (!(sz.w > 0 && sz.h > 0)) sz = fbSize(rfb);
    if (sz.w > 0 && sz.h > 0) {
      fbX = clamp(Math.round(fbX), 0, sz.w - 1);
      fbY = clamp(Math.round(fbY), 0, sz.h - 1);
      state.cursorInited = true;
      state.fbW = sz.w;
      state.fbH = sz.h;
    } else {
      fbX = Math.round(fbX);
      fbY = Math.round(fbY);
    }
    state.cursor.x = fbX;
    state.cursor.y = fbY;
    state.buttonMask = mask;
    if (typeof rfb.sendPointerEvent === "function") {
      rfb.sendPointerEvent(fbX, fbY, mask);
    } else if (typeof rfb._sendMouse === "function") {
      var c = fbToCanvas(rfb, fbX, fbY);
      rfb._mousePos = { x: c.x, y: c.y };
      rfb._mouseButtonMask = mask;
      rfb._sendMouse(c.x, c.y, mask);
    } else {
      return false;
    }
    updateCursorDot();
    return true;
  }

  function sendAtCursor(mask) {
    return sendPointer(state.cursor.x, state.cursor.y, mask);
  }

  function pulseClick(mask) {
    sendAtCursor(mask);
    sendAtCursor(0);
  }

  function leftClick() {
    pulseClick(BTN_LEFT);
  }

  function rightClick() {
    pulseClick(BTN_RIGHT);
  }

  function wheelPulse(mask) {
    sendAtCursor(mask);
    sendAtCursor(0);
  }

  function sendKey(keysym, code, down) {
    var rfb = getRFB();
    if (!rfb || typeof rfb.sendKey !== "function") return false;
    if (down === undefined) {
      rfb.sendKey(keysym, code, true);
      rfb.sendKey(keysym, code, false);
    } else {
      rfb.sendKey(keysym, code, down);
    }
    return true;
  }

  function typeText(text, delayMs) {
    delayMs = delayMs == null ? 4 : delayMs;
    var chars = arrayFrom(text || "");
    var i = 0;
    function step() {
      if (i >= chars.length) return Promise.resolve();
      var ch = chars[i++];
      if (ch === "\n" || ch === "\r") sendKey(XK_Return, "Enter");
      else if (ch === "\t") sendKey(XK_Tab, "Tab");
      else sendKey(keysymFromChar(ch), null);
      if (delayMs <= 0) return step();
      return new Promise(function (resolve) {
        safeTimeout(function () {
          step().then(resolve);
        }, delayMs, "typeText");
      });
    }
    return Promise.resolve().then(step);
  }

  function pasteViaClipboard(text) {
    var rfb = getRFB();
    if (rfb && typeof rfb.clipboardPasteFrom === "function") {
      rfb.clipboardPasteFrom(text);
    }
    var clip = qs("#noVNC_clipboard_text");
    if (clip) {
      clip.value = text;
    }
    sendKey(XK_Control_L, "ControlLeft", true);
    sendKey(0x0076, "KeyV", true);
    sendKey(0x0076, "KeyV", false);
    sendKey(XK_Control_L, "ControlLeft", false);
  }

  function applyLocalZoom() {
    var box = qs("#noVNC_container");
    if (!box) return;
    if (state.zoom <= 1.001) {
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      box.style.transform = "";
      box.style.transformOrigin = "";
      document.documentElement.classList.remove("ffpad-zoomed");
    } else {
      box.style.transformOrigin = "center center";
      box.style.transform = "scale(" + state.zoom + ")";
      document.documentElement.classList.add("ffpad-zoomed");
    }
    writeLS(LS_ZOOM, JSON.stringify({ z: state.zoom, x: state.panX, y: state.panY }));
    updateCursorDot();
  }

  function resetZoom() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyLocalZoom();
  }

  function fbToScreen(fbX, fbY) {
    var rfb = getRFB();
    var canvas = getCanvas(rfb);
    if (!canvas) return { x: -100, y: -100 };
    var rect = canvas.getBoundingClientRect();
    var sz = fbSize(rfb);
    var vp = viewportLoc(rfb);
    var vw = canvas.width || sz.w || 1;
    var vh = canvas.height || sz.h || 1;
    var x = rect.left + ((fbX - (vp.x || 0)) / vw) * rect.width;
    var y = rect.top + ((fbY - (vp.y || 0)) / vh) * rect.height;
    return { x: x, y: y };
  }

  function hideLegacyCircle() {
    var c = document.getElementById("ffpad-cursor");
    if (c) {
      try {
        c.style.display = "none";
        c.classList.remove("ffpad-visible", "ffpad-down");
        c.setAttribute("aria-hidden", "true");
      } catch (e) {}
    }
    els.cursor = null;
  }

  function ensureNoDotCursor(rfb) {
    rfb = rfb || getRFB();
    if (!rfb) return;
    try {
      if (rfb.showDotCursor) rfb.showDotCursor = false;
    } catch (e) {}
  }

  function cursorImageEmpty(rfb) {
    rfb = rfb || getRFB();
    if (!rfb) return true;
    var img = rfb._cursorImage;
    if (!img) return true;
    var w = img.w || 0;
    var h = img.h || 0;
    if (w <= 0 || h <= 0) return true;
    var px = img.rgbaPixels;
    if (!px || !px.length) return true;
    var i;
    for (i = 3; i < px.length; i += 4) {
      if (px[i]) return false;
    }
    return true;
  }

  function ensureFallbackArrow() {
    if (els.arrow && els.arrow.parentNode) return els.arrow;
    var el = document.getElementById("ffpad-arrow");
    if (!el) {
      el = document.createElement("div");
      el.id = "ffpad-arrow";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML =
        '<svg width="12" height="18" viewBox="0 0 12 18" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M1 1 L1 14.6 L4.3 11.4 L6.8 17.2 L9.4 16 L6.6 10.1 L11 10.1 Z" fill="#111" stroke="#fff" stroke-width="1.15" stroke-linejoin="round"/>' +
        "</svg>";
      if (document.body) document.body.appendChild(el);
    }
    els.arrow = el;
    return el;
  }

  function updateFallbackArrow(p) {
    var rfb = getRFB();
    var elapsed = state.connectedAt ? now() - state.connectedAt : 0;
    if (elapsed >= 1500 && cursorImageEmpty(rfb)) state.showFallbackArrow = true;
    var need =
      state.mode === "trackpad" &&
      state.cursorInited &&
      state.showFallbackArrow &&
      cursorImageEmpty(rfb);
    if (!need) {
      if (els.arrow) els.arrow.style.display = "none";
      return;
    }
    var el = ensureFallbackArrow();
    if (!el) return;
    p = p || fbToScreen(state.cursor.x, state.cursor.y);
    el.style.left = p.x + "px";
    el.style.top = p.y + "px";
    el.style.display = "block";
  }

  function scheduleFallbackCheck() {
    if (state.fallbackTimer) return;
    var delay = 1500;
    if (state.connectedAt) delay = Math.max(0, 1500 - (now() - state.connectedAt));
    state.fallbackTimer = safeTimeout(function () {
      state.fallbackTimer = 0;
      if (state.mode === "trackpad" && cursorImageEmpty(getRFB())) {
        state.showFallbackArrow = true;
      }
      updateFallbackArrow();
    }, delay, "fallback-timer");
  }

  function uninstallCursorHooks() {
    var cur = state.cursorHooked;
    var orig = state.cursorOrig;
    if (cur && orig) {
      try {
        if (orig.change) cur.change = orig.change;
        if (orig.move) cur.move = orig.move;
        if (orig._updateVisibility) cur._updateVisibility = orig._updateVisibility;
        if (orig._handleMouseMove) cur._handleMouseMove = orig._handleMouseMove;
        if (orig._hideCursor) cur._hideCursor = orig._hideCursor;
        if (orig._updatePosition) cur._updatePosition = orig._updatePosition;
        if (orig._showCursor) cur._showCursor = orig._showCursor;
      } catch (e) {}
    }
    state.cursorHooked = null;
    state.cursorOrig = null;
    if (state.cursorMO) {
      try {
        state.cursorMO.disconnect();
      } catch (e2) {}
      state.cursorMO = null;
    }
    state.watchedCursorCanvas = null;
  }

  function observeCursorCanvas(cur) {
    if (!cur || !cur._canvas || typeof MutationObserver !== "function") return;
    if (state.cursorMO && state.watchedCursorCanvas === cur._canvas) return;
    if (state.cursorMO) {
      try {
        state.cursorMO.disconnect();
      } catch (e) {}
      state.cursorMO = null;
    }
    state.watchedCursorCanvas = cur._canvas;
    state.cursorMO = new MutationObserver(
      safe(function () {
        if (state.mode !== "trackpad" || state.syncingCursor) return;
        var c = cur._canvas;
        if (!c || !c.style) return;
        var p = fbToScreen(state.cursor.x, state.cursor.y);
        var hx = (cur._hotSpot && cur._hotSpot.x) || 0;
        var hy = (cur._hotSpot && cur._hotSpot.y) || 0;
        var wantLeft = p.x - hx;
        var wantTop = p.y - hy;
        var left = parseFloat(c.style.left);
        var top = parseFloat(c.style.top);
        var vis = c.style.visibility;
        var needVis = vis === "hidden";
        var needPos =
          isNaN(left) ||
          isNaN(top) ||
          Math.abs(left - wantLeft) > 0.6 ||
          Math.abs(top - wantTop) > 0.6;
        if (needVis || needPos) syncNovncCursor();
      }, "cursor-mo")
    );
    try {
      state.cursorMO.observe(cur._canvas, {
        attributes: true,
        attributeFilter: ["style"]
      });
    } catch (e2) {}
  }

  function positionNovncCursor(p) {
    var rfb = getRFB();
    if (!rfb || !rfb._cursor) return false;
    var cur = rfb._cursor;
    try {
      var hasPos = cur._position && typeof cur._position.x === "number";
      var hasHot = cur._hotSpot && typeof cur._hotSpot.x === "number";
      var hasUpd = typeof cur._updatePosition === "function";
      if (hasPos && hasHot && hasUpd) {
        cur._position.x = p.x - cur._hotSpot.x;
        cur._position.y = p.y - cur._hotSpot.y;
        cur._updatePosition();
        if (typeof cur._showCursor === "function") cur._showCursor();
        else if (cur._canvas && cur._canvas.style) cur._canvas.style.visibility = "";
        return true;
      }
    } catch (e) {}
    try {
      if (typeof cur.move === "function") {
        cur.move(p.x, p.y);
        return true;
      }
    } catch (e2) {}
    return false;
  }

  function syncNovncCursor() {
    hideLegacyCircle();
    if (state.mode !== "trackpad") {
      if (els.arrow) els.arrow.style.display = "none";
      return;
    }
    if (state.syncingCursor) return;
    state.syncingCursor = true;
    try {
      ensureNoDotCursor(getRFB());
      var p = fbToScreen(state.cursor.x, state.cursor.y);
      positionNovncCursor(p);
      if (!cursorImageEmpty(getRFB())) {
        state.showFallbackArrow = false;
        if (els.arrow) els.arrow.style.display = "none";
      } else {
        updateFallbackArrow(p);
      }
    } finally {
      state.syncingCursor = false;
    }
  }

  function installCursorHooks(rfb) {
    if (state.mode !== "trackpad") return;
    rfb = rfb || getRFB();
    if (!rfb || !rfb._cursor) return;
    var cur = rfb._cursor;
    if (state.cursorHooked === cur && state.cursorOrig) {
      observeCursorCanvas(cur);
      return;
    }
    if (state.cursorHooked && state.cursorHooked !== cur) uninstallCursorHooks();
    var orig = {
      change: cur.change,
      move: cur.move,
      _updateVisibility: cur._updateVisibility,
      _handleMouseMove: cur._handleMouseMove,
      _hideCursor: cur._hideCursor,
      _updatePosition: cur._updatePosition,
      _showCursor: cur._showCursor
    };
    state.cursorOrig = orig;
    state.cursorHooked = cur;

    if (typeof orig._updatePosition === "function") {
      cur._updatePosition = function () {
        if (state.mode === "trackpad" && !state.syncingCursor) {
          try {
            var p = fbToScreen(state.cursor.x, state.cursor.y);
            if (this._position && this._hotSpot) {
              this._position.x = p.x - this._hotSpot.x;
              this._position.y = p.y - this._hotSpot.y;
            }
          } catch (e) {}
        }
        return orig._updatePosition.apply(this, arguments);
      };
    }
    if (typeof orig._hideCursor === "function") {
      cur._hideCursor = function () {
        if (state.mode === "trackpad") {
          try {
            if (typeof orig._showCursor === "function") orig._showCursor.apply(this, arguments);
            else if (this._canvas && this._canvas.style) this._canvas.style.visibility = "";
          } catch (e) {}
          return;
        }
        return orig._hideCursor.apply(this, arguments);
      };
    }
    if (typeof orig._updateVisibility === "function") {
      cur._updateVisibility = function () {
        if (state.mode === "trackpad") {
          try {
            if (typeof orig._showCursor === "function") orig._showCursor.call(this);
            else if (this._canvas && this._canvas.style) this._canvas.style.visibility = "";
          } catch (e) {}
          return;
        }
        return orig._updateVisibility.apply(this, arguments);
      };
    }
    if (typeof orig._handleMouseMove === "function") {
      cur._handleMouseMove = function () {
        if (state.mode === "trackpad") {
          syncNovncCursor();
          return;
        }
        return orig._handleMouseMove.apply(this, arguments);
      };
    }
    if (typeof orig.move === "function") {
      cur.move = function () {
        if (state.mode === "trackpad") {
          syncNovncCursor();
          return;
        }
        return orig.move.apply(this, arguments);
      };
    }
    if (typeof orig.change === "function") {
      cur.change = function () {
        var ret;
        try {
          ret = orig.change.apply(this, arguments);
        } catch (e) {}
        if (state.mode === "trackpad") syncNovncCursor();
        return ret;
      };
    }
    observeCursorCanvas(cur);
  }

  function updateCursorVisual() {
    hideLegacyCircle();
    if (state.mode !== "trackpad") {
      uninstallCursorHooks();
      if (els.arrow) els.arrow.style.display = "none";
      return;
    }
    var rfb = getRFB();
    ensureNoDotCursor(rfb);
    installCursorHooks(rfb);
    if (state.cursorInited) syncNovncCursor();
  }

  function updateCursorDot() {
    updateCursorVisual();
  }

  function toast(msg, duration) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.add("ffpad-show");
    clearTimeout(state.toastTimer);
    var ms = 1400;
    if (duration != null) {
      duration = Number(duration);
      if (!isNaN(duration) && duration >= 0) ms = duration;
    }
    state.toastTimer = safeTimeout(function () {
      els.toast.classList.remove("ffpad-show");
    }, ms, "toast");
  }

  function isMacroArray(parsed) {
    return !!(parsed && Object.prototype.toString.call(parsed) === "[object Array]");
  }

  function loadClearCacheMacro() {
    var next = defaultClearCacheMacro();
    var raw = readLS(LS_CLEAR_CACHE_MACRO, "");
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (isMacroArray(parsed)) next = parsed;
      } catch (e) {}
    }
    CLEAR_CACHE_MACRO = next;
    if (api) api.clearCacheMacro = CLEAR_CACHE_MACRO;
    return CLEAR_CACHE_MACRO;
  }

  function getClearCacheMacro() {
    if (api && api.clearCacheMacro && isMacroArray(api.clearCacheMacro)) {
      return api.clearCacheMacro;
    }
    return CLEAR_CACHE_MACRO;
  }

  function namedKeyInfo(name) {
    if (name == null) return null;
    var n = String(name);
    var lower = n.toLowerCase();
    if (lower === "delete") return { keysym: XK_Delete, code: "Delete" };
    if (lower === "return" || lower === "enter") return { keysym: XK_Return, code: "Enter" };
    if (lower === "escape") return { keysym: XK_Escape, code: "Escape" };
    if (lower === "tab") return { keysym: XK_Tab, code: "Tab" };
    if (lower === "space") return { keysym: XK_space, code: "Space" };
    if (n === "-" || lower === "minus") return { keysym: 0x002d, code: "Minus" };
    if (n === "=" || lower === "equal") return { keysym: 0x003d, code: "Equal" };
    if (n.length === 1) {
      var ch = n;
      var letter = ch.toLowerCase();
      var keysym;
      var code;
      if (letter >= "a" && letter <= "z") {
        keysym = keysymFromChar(letter);
        code = "Key" + letter.toUpperCase();
      } else if (ch >= "0" && ch <= "9") {
        keysym = keysymFromChar(ch);
        code = "Digit" + ch;
      } else {
        keysym = keysymFromChar(ch);
        code = ch;
      }
      return { keysym: keysym, code: code };
    }
    return null;
  }

  function modKeyInfo(name) {
    if (!name) return null;
    var lower = String(name).toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      return { keysym: XK_Control_L, code: "ControlLeft" };
    }
    if (lower === "shift") {
      return { keysym: XK_Shift_L, code: "ShiftLeft" };
    }
    if (lower === "alt") {
      return { keysym: XK_Alt_L, code: "AltLeft" };
    }
    return null;
  }

  function releaseMods(pressed) {
    var k;
    for (k = pressed.length - 1; k >= 0; k--) {
      try {
        sendKey(pressed[k].keysym, pressed[k].code, false);
      } catch (e) {}
    }
    pressed.length = 0;
  }

  function sendNamedKey(name) {
    var info = namedKeyInfo(name);
    if (!info) return;
    try {
      sendKey(info.keysym, info.code, true);
    } finally {
      try {
        sendKey(info.keysym, info.code, false);
      } catch (e) {}
    }
  }

  function sendCombo(parts) {
    if (!parts || !parts.length) return;
    var mods = [];
    var keyName = null;
    var i;
    for (i = 0; i < parts.length; i++) {
      var p = parts[i];
      var mod = modKeyInfo(p);
      if (mod) mods.push(mod);
      else keyName = p;
    }
    var pressed = [];
    try {
      for (i = 0; i < mods.length; i++) {
        sendKey(mods[i].keysym, mods[i].code, true);
        pressed.push(mods[i]);
      }
      if (keyName != null && keyName !== "") sendNamedKey(keyName);
    } finally {
      releaseMods(pressed);
    }
  }

  function waitMs(ms) {
    ms = Number(ms) || 0;
    if (ms < 0) ms = 0;
    return new Promise(function (resolve) {
      safeTimeout(function () {
        resolve();
      }, ms, "macro-wait");
    });
  }

  function runMacroSteps(steps) {
    steps = steps || [];
    var i = 0;
    function next() {
      if (i >= steps.length) return Promise.resolve();
      var step = steps[i++];
      if (!step) return next();
      try {
        if (step.combo) {
          sendCombo(step.combo);
          return next();
        }
        if (step.key != null && step.key !== "") {
          sendNamedKey(step.key);
          return next();
        }
        if (step.wait != null) {
          return waitMs(step.wait).then(next);
        }
      } catch (err) {
        try {
          console.warn("[ffpad] cache macro step:", err && (err.stack || err.message || err));
        } catch (e2) {}
        return Promise.reject(err);
      }
      return next();
    }
    return Promise.resolve().then(next);
  }

  function hardReload() {
    closeSettingsPanel();
    try {
      sendCombo(["ctrl", "shift", "r"]);
    } finally {
      toast("Hard reload sent");
    }
  }

  function zoomOut() {
    try {
      sendCombo(["ctrl", "-"]);
    } finally {
      toast("Zoom out");
    }
  }

  function zoomReset() {
    try {
      sendCombo(["ctrl", "0"]);
    } finally {
      toast("Zoom reset (site default)");
    }
  }

  function zoomIn() {
    try {
      sendCombo(["ctrl", "="]);
    } finally {
      toast("Zoom in");
    }
  }

  function runClearCache(cb) {
    if (state.clearCacheRunning && state.clearCachePromise) {
      return state.clearCachePromise;
    }
    state.clearCacheRunning = true;
    closeSettingsPanel();
    if (els.clearCacheBtn) {
      els.clearCacheBtn.disabled = true;
      els.clearCacheBtn.setAttribute("aria-disabled", "true");
    }
    toast("Clearing cache…");
    var steps = getClearCacheMacro();
    var promise = Promise.resolve()
      .then(function () {
        return runMacroSteps(steps);
      })
      .then(function () {
        toast("Cache cleared — cookies & logins kept", 2500);
      })
      .then(
        function () {},
        function (err) {
          try {
            console.warn("[ffpad] clear cache:", err && (err.stack || err.message || err));
          } catch (e) {}
        }
      )
      .then(function () {
        state.clearCacheRunning = false;
        state.clearCachePromise = null;
        if (els.clearCacheBtn) {
          els.clearCacheBtn.disabled = false;
          els.clearCacheBtn.removeAttribute("aria-disabled");
        }
        if (typeof cb === "function") {
          try {
            cb();
          } catch (e2) {}
        }
      });
    state.clearCachePromise = promise;
    return promise;
  }

  function reloadThisApp() {
    toast("Reloading app…");
    var finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      var url = location.pathname + "?ffpad_reload=" + Date.now() + (location.hash || "");
      try {
        if (typeof window.__ffpadReplaceLocation === "function") {
          window.__ffpadReplaceLocation(url);
          return;
        }
      } catch (e) {}
      try {
        location.replace(url);
      } catch (e2) {}
    }

    var pending = [];
    try {
      var sw = window.__ffpadServiceWorker || (navigator && navigator.serviceWorker);
      if (sw && typeof sw.getRegistrations === "function") {
        pending.push(
          Promise.resolve()
            .then(function () {
              return sw.getRegistrations();
            })
            .then(function (regs) {
              regs = regs || [];
              var u = [];
              var i;
              for (i = 0; i < regs.length; i++) {
                if (regs[i] && typeof regs[i].unregister === "function") {
                  try {
                    u.push(regs[i].unregister());
                  } catch (e3) {}
                }
              }
              return u.length ? Promise.all(u) : undefined;
            })
            .then(
              function () {},
              function () {}
            )
        );
      }
    } catch (e4) {}

    try {
      var cacheStore = window.__ffpadCaches || window.caches;
      if (cacheStore && typeof cacheStore.keys === "function") {
        pending.push(
          Promise.resolve()
            .then(function () {
              return cacheStore.keys();
            })
            .then(function (keys) {
              keys = keys || [];
              var d = [];
              var j;
              for (j = 0; j < keys.length; j++) {
                try {
                  d.push(cacheStore.delete(keys[j]));
                } catch (e5) {}
              }
              return d.length ? Promise.all(d) : undefined;
            })
            .then(
              function () {},
              function () {}
            )
        );
      }
    } catch (e6) {}

    if (pending.length) {
      Promise.all(pending).then(finish, finish);
    } else {
      finish();
    }
    safeTimeout(finish, 1500, "reload-app");
  }

  function ignoredTarget(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(
      "#ffpad-toolbar,#ffpad-paste,#ffpad-settings,#ffpad-kb,#ffpad-toast," +
        "#noVNC_control_bar_anchor,#noVNC_credentials_dlg,#noVNC_fallback_error," +
        "#fmgr_modal,#terminal_modal,.modal"
    );
  }

  function activeFingers() {
    var out = [];
    for (var id in state.fingers) {
      if (state.fingers.hasOwnProperty(id) && state.fingers[id].active) {
        out.push(state.fingers[id]);
      }
    }
    return out;
  }

  function centroid(fingers) {
    var x = 0;
    var y = 0;
    var n = fingers.length || 1;
    for (var i = 0; i < fingers.length; i++) {
      x += fingers[i].x;
      y += fingers[i].y;
    }
    return { x: x / n, y: y / n };
  }

  function fingerDist(fingers) {
    if (fingers.length < 2) return 0;
    return hypot(fingers[0].x - fingers[1].x, fingers[0].y - fingers[1].y);
  }

  function moveCursorBy(dxCss, dyCss) {
    syncFramebuffer("move");
    if (!state.cursorInited) return;
    var d = accelerate(dxCss, dyCss, state.speed);
    sendPointer(state.cursor.x + d.x, state.cursor.y + d.y, state.buttonMask);
  }

  function currentWheelStep() {
    var speed = state.scrollSpeed > 0 ? state.scrollSpeed : 1;
    var base = WHEEL_STEP_PX / speed;
    var boost = 1 + Math.min(1.2, (state.scrollTravel || 0) / 160);
    return Math.max(8, base / boost);
  }

  function wheelMasks() {
    var natural = !state.reverseScroll;
    return {
      fingersUp: natural ? BTN_WHEEL_DOWN : BTN_WHEEL_UP,
      fingersDown: natural ? BTN_WHEEL_UP : BTN_WHEEL_DOWN,
      fingersLeft: natural ? BTN_WHEEL_RIGHT : BTN_WHEEL_LEFT,
      fingersRight: natural ? BTN_WHEEL_LEFT : BTN_WHEEL_RIGHT
    };
  }

  function onTouchStart(ev) {
    if (state.mode !== "trackpad") return;
    if (ignoredTarget(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();

    syncFramebuffer("gesture");
    var rfb = getRFB();
    if (rfb) rfb.focusOnClick = false;

    var changed = ev && ev.changedTouches;
    if (!changed || !changed.length) return;
    for (var i = 0; i < changed.length; i++) {
      var t = changed[i];
      if (!t) continue;
      var id = t.identifier;
      if (id == null) id = i;
      var x = t.clientX != null ? t.clientX : 0;
      var y = t.clientY != null ? t.clientY : 0;
      state.fingers[id] = {
        id: id,
        x: x,
        y: y,
        startX: x,
        startY: y,
        startT: now(),
        active: true
      };
    }
    var fingers = activeFingers();
    state.fingerCount = fingers.length;
    state.moved = false;

    if (fingers.length === 1) {
      var tnow = now();
      state.awaitingHold = tnow < state.tapArmedUntil;
      if (state.awaitingHold) {
        // Second tap-down in the double-tap window: hold left for
        // click-drag / select. A quick release without movement is a
        // double-click (down/up from the first tap plus this down/up).
        state.gesture = "clickdrag";
        sendAtCursor(BTN_LEFT);
      } else if (state.gesture === "idle" || state.gesture === "one") {
        state.gesture = "one";
      }
    } else if (fingers.length >= 2) {
      var c = centroid(fingers);
      state.startCx = state.lastCx = c.x;
      state.startCy = state.lastCy = c.y;
      state.startDist = state.lastDist = fingerDist(fingers);
      state.accScrollX = 0;
      state.accScrollY = 0;
      state.scrollTravel = 0;
      state.awaitingHold = false;
      if (state.buttonMask & BTN_LEFT && state.gesture === "clickdrag") {
        sendAtCursor(0);
      }
      state.gesture = "two";
    }
  }

  function onTouchMove(ev) {
    if (state.mode !== "trackpad") return;
    if (ignoredTarget(ev.target) && !state.fingerCount) return;
    if (!state.fingerCount) return;
    ev.preventDefault();
    ev.stopPropagation();

    var movedTouches = ev && ev.changedTouches;
    if (!movedTouches || !movedTouches.length) return;
    for (var i = 0; i < movedTouches.length; i++) {
      var t = movedTouches[i];
      if (!t) continue;
      var f = state.fingers[t.identifier];
      if (!f) continue;
      f.x = t.clientX != null ? t.clientX : f.x;
      f.y = t.clientY != null ? t.clientY : f.y;
    }
    var fingers = activeFingers();
    if (!fingers.length) return;

    if (fingers.length === 1 && (state.gesture === "one" || state.gesture === "drag" || state.gesture === "clickdrag")) {
      var f0 = fingers[0];
      var dx = f0.x - (f0._lx == null ? f0.startX : f0._lx);
      var dy = f0.y - (f0._ly == null ? f0.startY : f0._ly);
      f0._lx = f0.x;
      f0._ly = f0.y;
      var fromStart = hypot(f0.x - f0.startX, f0.y - f0.startY);
      if (fromStart > DRAG_START_PX) {
        state.moved = true;
        if (state.gesture === "one") {
          state.gesture = "drag";
        }
      }
      if (state.gesture === "drag" || state.gesture === "clickdrag") {
        moveCursorBy(dx, dy);
      }
      return;
    }

    if (fingers.length >= 2) {
      var c = centroid(fingers);
      var dist = fingerDist(fingers);
      var dDist = Math.abs(dist - state.startDist);
      var dCent = hypot(c.x - state.startCx, c.y - state.startCy);

      if (state.gesture === "two") {
        if (dDist > PINCH_DIST_PX && dDist > dCent * 0.65) {
          state.gesture = "pinch";
        } else if (dCent > SCROLL_PX) {
          state.gesture = "scroll";
        }
      }

      if (state.gesture === "pinch") {
        if (state.lastDist > 1) {
          state.zoom = clamp(state.zoom * (dist / state.lastDist), 1, 3.2);
          if (state.zoom <= 1.001) {
            state.zoom = 1;
            state.panX = 0;
            state.panY = 0;
          }
          applyLocalZoom();
        }
        state.lastDist = dist;
        state.lastCx = c.x;
        state.lastCy = c.y;
        state.moved = true;
      } else if (state.gesture === "scroll") {
        var sx = c.x - state.lastCx;
        var sy = c.y - state.lastCy;
        state.accScrollX += sx;
        state.accScrollY += sy;
        state.scrollTravel += hypot(sx, sy);
        var step = currentWheelStep();
        var masks = wheelMasks();
        while (state.accScrollY <= -step) {
          wheelPulse(masks.fingersUp);
          state.accScrollY += step;
        }
        while (state.accScrollY >= step) {
          wheelPulse(masks.fingersDown);
          state.accScrollY -= step;
        }
        while (state.accScrollX <= -step) {
          wheelPulse(masks.fingersLeft);
          state.accScrollX += step;
        }
        while (state.accScrollX >= step) {
          wheelPulse(masks.fingersRight);
          state.accScrollX -= step;
        }
        state.lastCx = c.x;
        state.lastCy = c.y;
        state.moved = true;
      }
    }
  }

  function onTouchEnd(ev) {
    if (state.mode !== "trackpad") return;
    if (ignoredTarget(ev.target) && !state.fingerCount) return;
    if (!state.fingerCount && state.gesture === "idle") return;
    ev.preventDefault();
    ev.stopPropagation();

    var ended = [];
    var endedTouches = ev && ev.changedTouches;
    if (!endedTouches || !endedTouches.length) {
      if (!state.fingerCount) return;
    } else {
      for (var i = 0; i < endedTouches.length; i++) {
        var t = endedTouches[i];
        if (!t) continue;
        var f = state.fingers[t.identifier];
        if (!f) continue;
        if (t.clientX != null) f.x = t.clientX;
        if (t.clientY != null) f.y = t.clientY;
        f.active = false;
        f.endT = now();
        ended.push(f);
      }
    }
    var remaining = activeFingers();
    var gesture = state.gesture;

    if (remaining.length === 0) {
      var uniq = [];
      for (var id in state.fingers) {
        if (state.fingers.hasOwnProperty(id)) uniq.push(state.fingers[id]);
      }

      if (gesture === "clickdrag") {
        sendAtCursor(0);
        state.tapArmedUntil = 0;
      } else if (gesture === "drag") {
        sendAtCursor(0);
      } else if (gesture === "one" || gesture === "idle") {
        var f0 = ended[0];
        if (f0) {
          var dur = (f0.endT || now()) - f0.startT;
          var dist = hypot(f0.x - f0.startX, f0.y - f0.startY);
          if (!state.moved && dist < TAP_MOVE_PX && dur < TAP_MAX_MS) {
            if (state.awaitingHold) {
              leftClick();
              leftClick();
              state.lastTapAt = 0;
              state.tapArmedUntil = 0;
            } else {
              leftClick();
              state.lastTapAt = now();
              state.tapArmedUntil = state.lastTapAt + DOUBLE_TAP_MS;
            }
          }
        }
      } else if (gesture === "two") {
        var short = true;
        for (var k = 0; k < uniq.length; k++) {
          var fk = uniq[k];
          if (hypot(fk.x - fk.startX, fk.y - fk.startY) > TAP_MOVE_PX) short = false;
          if ((fk.endT || now()) - fk.startT > TAP_MAX_MS + 80) short = false;
        }
        if (short && !state.moved && uniq.length >= 2) {
          rightClick();
        }
      }

      state.fingers = {};
      state.fingerCount = 0;
      state.gesture = "idle";
      state.awaitingHold = false;
      state.moved = false;
    } else {
      state.fingerCount = remaining.length;
      // Stay in the two-finger gesture until every finger is up so a
      // staggered lift still counts as a two-finger tap, not a left click.
    }
  }

  function specialKey(ev) {
    switch (ev.key) {
      case "Backspace":
        return [XK_BackSpace, "Backspace"];
      case "Enter":
        return [XK_Return, "Enter"];
      case "Tab":
        return [XK_Tab, "Tab"];
      case "Escape":
        return [XK_Escape, "Escape"];
      case "ArrowLeft":
        return [XK_Left, "ArrowLeft"];
      case "ArrowUp":
        return [XK_Up, "ArrowUp"];
      case "ArrowRight":
        return [XK_Right, "ArrowRight"];
      case "ArrowDown":
        return [XK_Down, "ArrowDown"];
      case "Home":
        return [XK_Home, "Home"];
      case "End":
        return [XK_End, "End"];
      case "PageUp":
        return [XK_Page_Up, "PageUp"];
      case "PageDown":
        return [XK_Page_Down, "PageDown"];
      case "Delete":
        return [XK_Delete, "Delete"];
      case "Insert":
        return [XK_Insert, "Insert"];
      default:
        return null;
    }
  }

  function resetKbPad() {
    if (!els.kb) return;
    els.kb.value = KB_PAD;
    state.lastValue = KB_PAD;
  }

  function onKbKeyDown(ev) {
    if (!state.kbOpen) return;
    var spec = specialKey(ev);
    if (!spec) return;
    ev.preventDefault();
    sendKey(spec[0], spec[1]);
    if (ev.key === "Backspace" || ev.key === "Enter" || ev.key === "Tab") {
      resetKbPad();
    }
  }

  function onKbInput() {
    if (!state.kbOpen) return;
    var v = els.kb.value;
    var old = state.lastValue;
    var i = 0;
    var max = Math.min(v.length, old.length);
    while (i < max && v.charAt(i) === old.charAt(i)) i++;
    var deleted = old.length - i;
    var inserted = v.slice(i);
    var n;
    for (n = 0; n < deleted; n++) sendKey(XK_BackSpace, "Backspace");
    var chars = arrayFrom(inserted);
    for (n = 0; n < chars.length; n++) {
      var ch = chars[n];
      if (ch === "\n" || ch === "\r") sendKey(XK_Return, "Enter");
      else if (ch === "\t") sendKey(XK_Tab, "Tab");
      else sendKey(keysymFromChar(ch), null);
    }
    if (v.length < 2 || v.length > 80) resetKbPad();
    else state.lastValue = els.kb.value;
  }

  function openKeyboard() {
    state.kbOpen = true;
    document.documentElement.classList.add("ffpad-kb-open");
    if (els.kbBtn) els.kbBtn.setAttribute("aria-pressed", "true");
    resetKbPad();
    var rfb = getRFB();
    if (rfb) {
      rfb.focusOnClick = false;
      if (typeof rfb.blur === "function") rfb.blur();
    }
    // Focus MUST run inside the user gesture (touchend/click).
    if (els.kb) {
      els.kb.style.pointerEvents = "auto";
      els.kb.focus();
      try {
        els.kb.setSelectionRange(els.kb.value.length, els.kb.value.length);
      } catch (e) {}
    }
  }

  function closeKeyboard() {
    state.kbOpen = false;
    document.documentElement.classList.remove("ffpad-kb-open");
    if (els.kbBtn) els.kbBtn.setAttribute("aria-pressed", "false");
    if (els.kb) els.kb.blur();
  }

  function toggleKeyboard(ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (state.kbOpen) closeKeyboard();
    else openKeyboard();
  }

  function setMode(mode, persist) {
    var next = mode === "trackpad" ? "trackpad" : "touch";
    var prev = state.mode;
    state.mode = next;
    if (persist !== false) writeLS(LS_MODE, state.mode);
    document.documentElement.classList.toggle("ffpad-trackpad", state.mode === "trackpad");
    if (els.modeBtn) {
      els.modeBtn.textContent = state.mode === "trackpad" ? "Trackpad" : "Touch";
      els.modeBtn.setAttribute("aria-pressed", state.mode === "trackpad" ? "true" : "false");
    }
    var rfb = getRFB();
    if (rfb) rfb.focusOnClick = state.mode !== "trackpad" && !state.kbOpen;
    if (next === "trackpad") {
      ensureNoDotCursor(rfb);
      installCursorHooks(rfb);
      if (state.cursorInited && prev !== "trackpad") {
        sendAtCursor(state.buttonMask || 0);
      }
      updateCursorDot();
    } else {
      uninstallCursorHooks();
      if (els.arrow) els.arrow.style.display = "none";
      hideLegacyCircle();
    }
  }

  function toggleMode(ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    setMode(state.mode === "trackpad" ? "touch" : "trackpad");
    toast(state.mode === "trackpad" ? "Trackpad mode" : "Touch mode (noVNC)");
  }

  function visRect() {
    var vv = window.visualViewport;
    if (vv && vv.width > 0 && vv.height > 0) {
      return {
        left: vv.offsetLeft || 0,
        top: vv.offsetTop || 0,
        width: vv.width,
        height: vv.height
      };
    }
    return {
      left: 0,
      top: 0,
      width: window.innerWidth || 0,
      height: window.innerHeight || 0
    };
  }

  function toolbarBoxSize() {
    if (!els.toolbar) {
      return { w: state.toolbarCollapsed ? 56 : 280, h: state.toolbarCollapsed ? 56 : 64 };
    }
    var w = els.toolbar.offsetWidth || 0;
    var h = els.toolbar.offsetHeight || 0;
    var r = els.toolbar.getBoundingClientRect();
    if (r.width > w) w = r.width;
    if (r.height > h) h = r.height;
    if (!state.toolbarCollapsed) {
      var row = qs(".ffpad-row", els.toolbar);
      if (row) {
        var rr = row.getBoundingClientRect();
        var cs = window.getComputedStyle(els.toolbar);
        var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        if (rr.width + padX > w) w = rr.width + padX;
        if (rr.height + padY > h) h = rr.height + padY;
      }
    }
    if (w < 8) w = state.toolbarCollapsed ? 56 : 280;
    if (h < 8) h = state.toolbarCollapsed ? 56 : 64;
    return { w: w, h: h };
  }

  function placeToolbar(x, y, persist) {
    if (!els.toolbar) return;
    var sz = toolbarBoxSize();
    var w = sz.w;
    var h = sz.h;
    var vr = visRect();
    var minX = vr.left + 8;
    var minY = vr.top + 8;
    var maxX = Math.max(minX, vr.left + vr.width - w - 8);
    var maxY = Math.max(minY, vr.top + vr.height - h - 8);
    x = clamp(x, minX, maxX);
    y = clamp(y, minY, maxY);
    els.toolbar.style.left = x + "px";
    els.toolbar.style.top = y + "px";
    els.toolbar.style.right = "auto";
    els.toolbar.style.bottom = "auto";
    if (persist !== false) writeLS(LS_TOOLBAR, JSON.stringify({ x: x, y: y }));
  }

  function defaultToolbarPos() {
    var sz = toolbarBoxSize();
    var w = sz.w || 280;
    var h = sz.h || 70;
    var inset = 12;
    var vr = visRect();
    return {
      x: vr.left + vr.width - w - inset,
      y: vr.top + vr.height - h - inset - 8
    };
  }

  function savedToolbarPos() {
    var raw = readLS(LS_TOOLBAR, "");
    if (raw) {
      try {
        var p = JSON.parse(raw);
        if (typeof p.x === "number" && typeof p.y === "number") return p;
      } catch (e) {}
    }
    return null;
  }

  function restoreToolbar() {
    var p = savedToolbarPos();
    if (p) {
      placeToolbar(p.x, p.y);
      return;
    }
    var d = defaultToolbarPos();
    placeToolbar(d.x, d.y);
  }

  function keepToolbarInView() {
    if (!els.toolbar || state.toolbarDragging) return;
    var p = savedToolbarPos();
    if (!p) p = defaultToolbarPos();
    placeToolbar(p.x, p.y, false);
    layoutPanels();
  }

  function toolbarPos() {
    if (!els.toolbar) return { x: 0, y: 0 };
    return {
      x: parseFloat(els.toolbar.style.left) || els.toolbar.offsetLeft || 0,
      y: parseFloat(els.toolbar.style.top) || els.toolbar.offsetTop || 0
    };
  }

  function isToolbarCollapsed() {
    return !!state.toolbarCollapsed;
  }

  function collapseToolbar() {
    setToolbarCollapsed(true);
  }

  function expandToolbar() {
    setToolbarCollapsed(false);
  }

  function setToolbarCollapsed(collapsed, persist) {
    collapsed = !!collapsed;
    state.toolbarCollapsed = collapsed;
    if (els.toolbar) {
      els.toolbar.classList.toggle("ffpad-collapsed", collapsed);
      els.toolbar.setAttribute("data-collapsed", collapsed ? "1" : "0");
    }
    if (els.collapseBtn) {
      els.collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      els.collapseBtn.setAttribute("aria-hidden", collapsed ? "true" : "false");
    }
    if (els.pill) {
      els.pill.setAttribute("aria-expanded", collapsed ? "false" : "true");
      els.pill.setAttribute("aria-hidden", collapsed ? "false" : "true");
      els.pill.tabIndex = collapsed ? 0 : -1;
    }
    if (collapsed) {
      closePasteSheet();
      closeSettingsPanel();
    }
    if (persist !== false) writeLS(LS_TOOLBAR_COLLAPSED, collapsed ? "1" : "0");
    function reclamp() {
      if (!els.toolbar) return;
      var p = toolbarPos();
      placeToolbar(p.x, p.y, false);
      layoutPanels();
    }
    reclamp();
    safeRaf(reclamp, "toolbar-reclamp");
  }

  function layoutPanels() {
    if (!els.toolbar || !els.settings || !els.paste) return;
    if (state.toolbarCollapsed) {
      els.toolbar.classList.remove("ffpad-panels-up", "ffpad-panels-down");
      els.settings.classList.remove("ffpad-open");
      els.paste.classList.remove("ffpad-open");
      if (els.pasteBtn) els.pasteBtn.setAttribute("aria-pressed", "false");
      if (els.gearBtn) els.gearBtn.setAttribute("aria-pressed", "false");
      els.settings.style.maxHeight = "";
      els.paste.style.maxHeight = "";
      return;
    }
    var settingsOpen = els.settings.classList.contains("ffpad-open");
    var pasteOpen = els.paste.classList.contains("ffpad-open");
    var any = settingsOpen || pasteOpen;
    var vr = visRect();
    var row = qs(".ffpad-row", els.toolbar) || els.toolbar;
    var rowRect = row.getBoundingClientRect();
    var rowMid = rowRect.top + rowRect.height / 2;
    var viewMid = vr.top + vr.height / 2;
    var openUp = rowMid >= viewMid;
    els.toolbar.classList.toggle("ffpad-panels-up", any && openUp);
    els.toolbar.classList.toggle("ffpad-panels-down", any && !openUp);

    function applyMax(el, isOpen) {
      if (!el) return;
      if (!isOpen) {
        el.style.maxHeight = "";
        return;
      }
      var spaceAbove = Math.max(0, rowRect.top - vr.top - 10);
      var spaceBelow = Math.max(0, vr.top + vr.height - rowRect.bottom - 10);
      var maxH = openUp ? spaceAbove : spaceBelow;
      if (maxH < 96) maxH = Math.max(96, Math.floor(vr.height * 0.45));
      var cap = Math.max(80, Math.min(maxH, vr.height - 16));
      el.style.maxHeight = Math.floor(cap) + "px";
    }
    applyMax(els.settings, settingsOpen);
    applyMax(els.paste, pasteOpen);
  }

  function onViewportChange() {
    keepToolbarInView();
    layoutPanels();
    updateCursorDot();
  }

  function closePasteSheet() {
    if (!els.paste) return;
    els.paste.classList.remove("ffpad-open");
    if (els.pasteBtn) els.pasteBtn.setAttribute("aria-pressed", "false");
    layoutPanels();
  }

  function closeSettingsPanel() {
    if (!els.settings) return;
    els.settings.classList.remove("ffpad-open");
    if (els.gearBtn) els.gearBtn.setAttribute("aria-pressed", "false");
    layoutPanels();
  }

  function centerCursor() {
    var sz = officialFbSize(getRFB());
    if (!(sz.w > 0 && sz.h > 0)) sz = fbSize(getRFB());
    if (!centerCursorOnFb(sz, true)) {
      toast("No framebuffer yet");
      return false;
    }
    toast("Cursor centered");
    return true;
  }

  function setReverseScroll(v, persist) {
    state.reverseScroll = !!v;
    if (persist !== false) writeLS(LS_REVERSE, state.reverseScroll ? "1" : "0");
    if (els.reverseScroll) els.reverseScroll.checked = state.reverseScroll;
  }

  function setScrollSpeed(s, persist) {
    s = parseFloat(s);
    if (isNaN(s) || s <= 0) return;
    state.scrollSpeed = clamp(s, 0.5, 3);
    if (persist !== false) writeLS(LS_SCROLL, String(state.scrollSpeed));
    if (els.scrollSpeed) els.scrollSpeed.value = String(state.scrollSpeed);
    if (els.scrollVal) els.scrollVal.textContent = state.scrollSpeed.toFixed(2);
  }

  function bindToolbarDrag() {
    function bindSurface(el, tapAction) {
      if (!el) return;
      var startX = 0;
      var startY = 0;
      var origX = 0;
      var origY = 0;
      var active = false;
      var dragged = false;
      var skipClick = false;
      var threshold = tapAction ? TAP_MOVE_PX : 0;

      function begin(x, y) {
        active = true;
        dragged = false;
        state.toolbarDragging = true;
        startX = x;
        startY = y;
        var p = toolbarPos();
        origX = p.x;
        origY = p.y;
      }

      function move(x, y) {
        if (!active) return;
        var dx = x - startX;
        var dy = y - startY;
        if (!dragged && hypot(dx, dy) > Math.max(threshold, 0.5)) {
          dragged = true;
        }
        if (!tapAction || dragged) {
          placeToolbar(origX + dx, origY + dy);
        }
      }

      function end() {
        if (!active) return;
        active = false;
        state.toolbarDragging = false;
        if (tapAction && !dragged) {
          tapAction();
        } else if (tapAction && dragged) {
          skipClick = true;
        }
      }

      listen(
        el,
        "touchstart",
        function (ev) {
          var t0 = ev && ev.changedTouches && ev.changedTouches[0];
          if (!t0) return;
          ev.preventDefault();
          ev.stopPropagation();
          begin(t0.clientX, t0.clientY);
        },
        { passive: false },
        "toolbar-touchstart"
      );
      listen(
        el,
        "touchmove",
        function (ev) {
          var t0 = ev && ev.changedTouches && ev.changedTouches[0];
          if (!active || !t0) return;
          ev.preventDefault();
          ev.stopPropagation();
          move(t0.clientX, t0.clientY);
        },
        { passive: false },
        "toolbar-touchmove"
      );
      listen(
        el,
        "touchend",
        function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          end();
        },
        { passive: false },
        "toolbar-touchend"
      );
      listen(
        el,
        "touchcancel",
        function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          if (ev && ev.stopPropagation) ev.stopPropagation();
          if (active) {
            active = false;
            state.toolbarDragging = false;
          }
        },
        { passive: false },
        "toolbar-touchcancel"
      );

      listen(
        el,
        "mousedown",
        function (ev) {
          if (ev.button != null && ev.button !== 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          begin(ev.clientX, ev.clientY);
          var mm = safe(function (e) {
            move(e.clientX, e.clientY);
          }, "toolbar-mousemove");
          var mu = safe(function () {
            window.removeEventListener("mousemove", mm);
            window.removeEventListener("mouseup", mu);
            end();
          }, "toolbar-mouseup");
          window.addEventListener("mousemove", mm);
          window.addEventListener("mouseup", mu);
        },
        false,
        "toolbar-mousedown"
      );

      if (tapAction) {
        listen(
          el,
          "click",
          function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (skipClick) {
              skipClick = false;
              return;
            }
            if (state.toolbarCollapsed) tapAction();
          },
          false,
          "toolbar-click"
        );
      }
    }

    bindSurface(els.handle, null);
    bindSurface(els.pill, function () {
      if (state.toolbarCollapsed) expandToolbar();
    });
  }

  function toggleSettings(ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (state.toolbarCollapsed) return;
    var open = !els.settings.classList.contains("ffpad-open");
    els.settings.classList.toggle("ffpad-open", open);
    els.paste.classList.remove("ffpad-open");
    if (els.pasteBtn) els.pasteBtn.setAttribute("aria-pressed", "false");
    els.gearBtn.setAttribute("aria-pressed", open ? "true" : "false");
    keepToolbarInView();
    layoutPanels();
    safeRaf(function () {
      keepToolbarInView();
      layoutPanels();
    }, "settings-layout");
  }

  function togglePaste(ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (state.toolbarCollapsed) return;
    var open = !els.paste.classList.contains("ffpad-open");
    els.paste.classList.toggle("ffpad-open", open);
    els.settings.classList.remove("ffpad-open");
    if (els.gearBtn) els.gearBtn.setAttribute("aria-pressed", "false");
    els.pasteBtn.setAttribute("aria-pressed", open ? "true" : "false");
    keepToolbarInView();
    layoutPanels();
    if (open && els.pasteBox) {
      els.pasteBox.focus();
    }
    safeRaf(function () {
      keepToolbarInView();
      layoutPanels();
    }, "paste-layout");
  }

  function doPasteType() {
    var text = (els.pasteBox && els.pasteBox.value) || "";
    if (!text) {
      toast("Nothing to paste");
      return;
    }
    closePasteSheet();
    toast("Typing " + text.length + " chars");
    typeText(text, 6);
  }

  function doPasteCtrlV() {
    var text = (els.pasteBox && els.pasteBox.value) || "";
    if (!text) {
      toast("Nothing to paste");
      return;
    }
    pasteViaClipboard(text);
    closePasteSheet();
    toast("Sent clipboard + Ctrl+V");
  }

  function buildDom() {
    if (qs("#ffpad-toolbar")) return;

    hideLegacyCircle();
    ensureFallbackArrow();
    if (els.arrow) els.arrow.style.display = "none";

    var kb = document.createElement("textarea");
    kb.id = "ffpad-kb";
    kb.setAttribute("autocapitalize", "off");
    kb.setAttribute("autocomplete", "off");
    kb.setAttribute("autocorrect", "off");
    kb.setAttribute("spellcheck", "false");
    kb.setAttribute("tabindex", "-1");
    kb.setAttribute("aria-hidden", "true");
    kb.value = KB_PAD;
    document.body.appendChild(kb);
    els.kb = kb;

    var toastEl = document.createElement("div");
    toastEl.id = "ffpad-toast";
    document.body.appendChild(toastEl);
    els.toast = toastEl;

    var bar = document.createElement("div");
    bar.id = "ffpad-toolbar";
    bar.innerHTML =
      '<button type="button" class="ffpad-pill" aria-label="Expand toolbar" aria-expanded="false" aria-hidden="true" tabindex="-1">▴</button>' +
      '<div class="ffpad-row">' +
      '<div class="ffpad-handle" title="Drag toolbar" aria-label="Move toolbar"></div>' +
      '<button type="button" class="ffpad-mode" aria-pressed="false">Touch</button>' +
      '<button type="button" class="ffpad-kb">Keyboard</button>' +
      '<button type="button" class="ffpad-paste">Paste</button>' +
      '<button type="button" class="ffpad-gear" aria-label="Settings">⚙</button>' +
      '<button type="button" class="ffpad-collapse" aria-label="Collapse toolbar" aria-expanded="true">▾</button>' +
      "</div>" +
      '<div id="ffpad-settings">' +
      '<label>Pointer speed <span class="ffpad-speed-val">1.25</span></label>' +
      '<input type="range" min="0.5" max="3" step="0.05" value="1.25" class="ffpad-speed">' +
      '<label>Scroll speed <span class="ffpad-scroll-val">1.25</span></label>' +
      '<input type="range" min="0.5" max="3" step="0.05" value="1.25" class="ffpad-scroll-speed">' +
      '<label class="ffpad-check"><input type="checkbox" class="ffpad-reverse-scroll"> Reverse scroll direction</label>' +
      '<label class="ffpad-check"><input type="checkbox" class="ffpad-ctrlv" checked> Prefer Ctrl+V after clipboard send</label>' +
      '<div class="ffpad-paste-actions">' +
      '<button type="button" class="ffpad-left">Left click</button>' +
      '<button type="button" class="ffpad-right">Right click</button>' +
      "</div>" +
      '<button type="button" class="ffpad-center">Center cursor</button>' +
      '<button type="button" class="ffpad-reset-zoom">Reset local zoom</button>' +
      '<label class="ffpad-zoom-heading">Page zoom</label>' +
      '<div class="ffpad-zoom-row">' +
      '<button type="button" class="ffpad-zoom-out">Zoom \u2212</button>' +
      '<button type="button" class="ffpad-zoom-reset">100%</button>' +
      '<button type="button" class="ffpad-zoom-in">Zoom +</button>' +
      "</div>" +
      '<div class="ffpad-zoom-hint">Remembered per site</div>' +
      '<label class="ffpad-cache-heading">Cache</label>' +
      '<button type="button" class="ffpad-hard-reload">Hard reload (clear cache)</button>' +
      '<button type="button" class="ffpad-clear-cache">Clear site cache</button>' +
      '<button type="button" class="ffpad-reload-app">Reload this app</button>' +
      "</div>" +
      '<div id="ffpad-paste">' +
      "<label>Paste text (iPhone clipboard works here)</label>" +
      '<textarea class="ffpad-paste-box" rows="3" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Paste or type, then send"></textarea>' +
      '<div class="ffpad-paste-actions">' +
      '<button type="button" class="ffpad-type">Type keys</button>' +
      '<button type="button" class="ffpad-clip">Clipboard + Ctrl+V</button>' +
      "</div>" +
      "</div>";
    document.body.appendChild(bar);
    els.toolbar = bar;
    els.handle = qs(".ffpad-handle", bar);
    els.pill = qs(".ffpad-pill", bar);
    els.collapseBtn = qs(".ffpad-collapse", bar);
    els.modeBtn = qs(".ffpad-mode", bar);
    els.kbBtn = qs(".ffpad-kb", bar);
    els.pasteBtn = qs(".ffpad-paste", bar);
    els.gearBtn = qs(".ffpad-gear", bar);
    els.settings = qs("#ffpad-settings", bar);
    els.paste = qs("#ffpad-paste", bar);
    els.speed = qs(".ffpad-speed", bar);
    els.speedVal = qs(".ffpad-speed-val", bar);
    els.scrollSpeed = qs(".ffpad-scroll-speed", bar);
    els.scrollVal = qs(".ffpad-scroll-val", bar);
    els.reverseScroll = qs(".ffpad-reverse-scroll", bar);
    els.ctrlv = qs(".ffpad-ctrlv", bar);
    els.pasteBox = qs(".ffpad-paste-box", bar);
    els.centerBtn = qs(".ffpad-center", bar);
    els.hardReloadBtn = qs(".ffpad-hard-reload", bar);
    els.clearCacheBtn = qs(".ffpad-clear-cache", bar);
    els.reloadAppBtn = qs(".ffpad-reload-app", bar);
    els.zoomOutBtn = qs(".ffpad-zoom-out", bar);
    els.zoomResetBtn = qs(".ffpad-zoom-reset", bar);
    els.zoomInBtn = qs(".ffpad-zoom-in", bar);

    function bindTap(el, fn) {
      var last = 0;
      listen(
        el,
        "touchend",
        function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          last = Date.now();
          fn(ev);
        },
        { passive: false },
        "bindTap-touchend"
      );
      listen(
        el,
        "click",
        function (ev) {
          if (Date.now() - last < 450) {
            ev.preventDefault();
            return;
          }
          fn(ev);
        },
        false,
        "bindTap-click"
      );
    }

    bindTap(els.modeBtn, toggleMode);
    bindTap(els.kbBtn, toggleKeyboard);
    bindTap(els.pasteBtn, togglePaste);
    bindTap(els.gearBtn, toggleSettings);
    bindTap(els.collapseBtn, function (ev) {
      if (ev) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      collapseToolbar();
    });

    bindTap(qs(".ffpad-type", bar), function (ev) {
      if (ev) ev.preventDefault();
      doPasteType();
    });
    bindTap(qs(".ffpad-clip", bar), function (ev) {
      if (ev) ev.preventDefault();
      doPasteCtrlV();
    });
    bindTap(qs(".ffpad-left", bar), function (ev) {
      if (ev) ev.preventDefault();
      leftClick();
    });
    bindTap(qs(".ffpad-right", bar), function (ev) {
      if (ev) ev.preventDefault();
      rightClick();
    });
    bindTap(qs(".ffpad-center", bar), function (ev) {
      if (ev) ev.preventDefault();
      centerCursor();
    });
    bindTap(qs(".ffpad-reset-zoom", bar), function (ev) {
      if (ev) ev.preventDefault();
      resetZoom();
      toast("Zoom reset");
    });
    bindTap(els.zoomOutBtn, function (ev) {
      if (ev) ev.preventDefault();
      zoomOut();
    });
    bindTap(els.zoomResetBtn, function (ev) {
      if (ev) ev.preventDefault();
      zoomReset();
    });
    bindTap(els.zoomInBtn, function (ev) {
      if (ev) ev.preventDefault();
      zoomIn();
    });
    bindTap(els.hardReloadBtn, function (ev) {
      if (ev) ev.preventDefault();
      hardReload();
    });
    bindTap(els.clearCacheBtn, function (ev) {
      if (ev) ev.preventDefault();
      if (els.clearCacheBtn && els.clearCacheBtn.disabled) return;
      if (state.clearCacheRunning) return;
      runClearCache();
    });
    bindTap(els.reloadAppBtn, function (ev) {
      if (ev) ev.preventDefault();
      reloadThisApp();
    });

    listen(
      els.speed,
      "input",
      function () {
        state.speed = parseFloat(els.speed.value) || 1.25;
        els.speedVal.textContent = state.speed.toFixed(2);
        writeLS(LS_SPEED, String(state.speed));
      },
      false,
      "speed-input"
    );
    listen(
      els.scrollSpeed,
      "input",
      function () {
        setScrollSpeed(els.scrollSpeed.value);
      },
      false,
      "scroll-input"
    );
    listen(
      els.reverseScroll,
      "change",
      function () {
        setReverseScroll(!!els.reverseScroll.checked);
      },
      false,
      "reverse-change"
    );
    listen(
      els.ctrlv,
      "change",
      function () {
        state.useCtrlV = !!els.ctrlv.checked;
        writeLS(LS_CTRLV, state.useCtrlV ? "1" : "0");
      },
      false,
      "ctrlv-change"
    );

    listen(kb, "keydown", onKbKeyDown, false, "kb-keydown");
    listen(kb, "input", onKbInput, false, "kb-input");
    listen(
      kb,
      "blur",
      function () {
        if (state.kbOpen) {
          safeTimeout(function () {
            if (state.kbOpen && document.activeElement !== kb) {
              /* leave closed if the user dismissed */
            }
          }, 0, "kb-blur");
        }
      },
      false,
      "kb-blur-ev"
    );

    bindToolbarDrag();
  }

  function applyPwaHints() {
    var title = document.querySelector("title");
    if (title && /^(APP_NAME|Firefox)?$/.test(title.textContent.trim())) {
      title.textContent = "Firefox Trackpad";
    }
    var metas = document.querySelectorAll('meta[name="apple-mobile-web-app-title"]');
    if (metas.length) {
      for (var i = 0; i < metas.length; i++) metas[i].setAttribute("content", "Firefox Trackpad");
    } else {
      var m = document.createElement("meta");
      m.setAttribute("name", "apple-mobile-web-app-title");
      m.setAttribute("content", "Firefox Trackpad");
      document.head.appendChild(m);
    }
    if (!document.querySelector('meta[name="apple-mobile-web-app-capable"]')) {
      var cap = document.createElement("meta");
      cap.setAttribute("name", "apple-mobile-web-app-capable");
      cap.setAttribute("content", "yes");
      document.head.appendChild(cap);
    }
  }

  function attachTouch() {
    var opts = { capture: true, passive: false };
    listen(document, "touchstart", onTouchStart, opts, "touchstart");
    listen(document, "touchmove", onTouchMove, opts, "touchmove");
    listen(document, "touchend", onTouchEnd, opts, "touchend");
    listen(document, "touchcancel", onTouchEnd, opts, "touchcancel");
    listen(
      document,
      "contextmenu",
      function (ev) {
        if (state.mode === "trackpad" && !ignoredTarget(ev.target)) {
          ev.preventDefault();
        }
      },
      true,
      "contextmenu"
    );
    listen(
      document,
      "gesturestart",
      function (ev) {
        if (state.mode === "trackpad" && !ignoredTarget(ev.target)) ev.preventDefault();
      },
      { capture: true, passive: false },
      "gesturestart"
    );
    listen(
      document,
      "gesturechange",
      function (ev) {
        if (state.mode === "trackpad" && !ignoredTarget(ev.target)) ev.preventDefault();
      },
      { capture: true, passive: false },
      "gesturechange"
    );
  }

  function tickRfb() {
    var rfb = getRFB();
    hookRfbEvents(rfb);
    watchCanvas(rfb);
    syncFramebuffer("tick");
    if (rfb && state.mode === "trackpad") rfb.focusOnClick = false;
    updateCursorDot();
    keepToolbarInView();
  }

  function init(opts) {
    opts = opts || {};
    if (state.booted && !opts.forceReinit) {
      return api;
    }
    buildDom();
    applyPwaHints();

    var savedMode = readLS(LS_MODE, "");
    var defaultMode = isTouchDevice() || opts.forceTrackpad || isTest() ? "trackpad" : "touch";
    setMode(savedMode === "trackpad" || savedMode === "touch" ? savedMode : defaultMode, false);

    var spd = parseFloat(readLS(LS_SPEED, String(state.speed)));
    if (!isNaN(spd) && spd > 0) state.speed = spd;
    if (els.speed) {
      els.speed.value = String(state.speed);
      els.speedVal.textContent = state.speed.toFixed(2);
    }
    var scspd = parseFloat(readLS(LS_SCROLL, String(state.scrollSpeed)));
    if (!isNaN(scspd) && scspd > 0) setScrollSpeed(scspd, false);
    else setScrollSpeed(state.scrollSpeed, false);
    setReverseScroll(readLS(LS_REVERSE, "0") === "1", false);
    state.useCtrlV = readLS(LS_CTRLV, "1") !== "0";
    if (els.ctrlv) els.ctrlv.checked = state.useCtrlV;

    try {
      var z = JSON.parse(readLS(LS_ZOOM, ""));
      if (z && typeof z.z === "number") {
        state.zoom = z.z;
        state.panX = z.x || 0;
        state.panY = z.y || 0;
        applyLocalZoom();
      }
    } catch (e) {}

    restoreToolbar();
    setToolbarCollapsed(readLS(LS_TOOLBAR_COLLAPSED, "0") === "1", false);
    stripReloadParam();
    loadClearCacheMacro();
    safeRaf(function () {
      restoreToolbar();
      layoutPanels();
      updateCursorDot();
    }, "init-layout");
    if (!state.windowBound) {
      state.windowBound = true;
      attachTouch();
      tickRfb();
      setInterval(safe(tickRfb, "tick"), 1000);
      listen(window, "resize", onViewportChange, false, "resize");
      listen(window, "orientationchange", onViewportChange, false, "orientation");
      var vv = window.visualViewport;
      if (vv && typeof vv.addEventListener === "function") {
        listen(vv, "resize", onViewportChange, false, "vv-resize");
        listen(vv, "scroll", onViewportChange, false, "vv-scroll");
      }
    } else {
      tickRfb();
      keepToolbarInView();
    }
    state.booted = true;
    try {
      window.dispatchEvent(new CustomEvent("ffpad-ready", { detail: api }));
    } catch (e) {
      try {
        var ev = document.createEvent("Event");
        ev.initEvent("ffpad-ready", true, true);
        window.dispatchEvent(ev);
      } catch (e2) {}
    }
    return api;
  }

  var api = {
    version: VERSION,
    init: init,
    getRFB: getRFB,
    getMode: function () {
      return state.mode;
    },
    setMode: setMode,
    getCursor: function () {
      return { x: state.cursor.x, y: state.cursor.y };
    },
    setCursor: function (x, y) {
      var sz = officialFbSize(getRFB());
      if (!(sz.w > 0 && sz.h > 0)) sz = fbSize(getRFB());
      x = Number(x);
      y = Number(y);
      if (sz.w > 0 && sz.h > 0) {
        x = clamp(Math.round(x), 0, sz.w - 1);
        y = clamp(Math.round(y), 0, sz.h - 1);
        state.cursorInited = true;
        state.fbW = sz.w;
        state.fbH = sz.h;
      }
      state.cursor.x = x;
      state.cursor.y = y;
      sendAtCursor(state.buttonMask);
    },
    getSpeed: function () {
      return state.speed;
    },
    setSpeed: function (s) {
      state.speed = s;
      if (els.speed) {
        els.speed.value = String(s);
        els.speedVal.textContent = Number(s).toFixed(2);
      }
    },
    getReverseScroll: function () {
      return !!state.reverseScroll;
    },
    setReverseScroll: setReverseScroll,
    getScrollSpeed: function () {
      return state.scrollSpeed;
    },
    setScrollSpeed: setScrollSpeed,
    centerCursor: centerCursor,
    syncFramebuffer: syncFramebuffer,
    placeToolbar: function (x, y) {
      placeToolbar(x, y);
      layoutPanels();
    },
    layoutPanels: layoutPanels,
    closePaste: closePasteSheet,
    keepToolbarInView: keepToolbarInView,
    collapseToolbar: collapseToolbar,
    expandToolbar: expandToolbar,
    isToolbarCollapsed: isToolbarCollapsed,
    setToolbarCollapsed: setToolbarCollapsed,
    sendPointer: sendPointer,
    fbToScreen: fbToScreen,
    leftClick: leftClick,
    rightClick: rightClick,
    typeText: typeText,
    pasteViaClipboard: pasteViaClipboard,
    keysymFromChar: keysymFromChar,
    accelerate: accelerate,
    unicodeToKeysym: unicodeToKeysym,
    openKeyboard: openKeyboard,
    closeKeyboard: closeKeyboard,
    resetZoom: resetZoom,
    zoomIn: zoomIn,
    zoomOut: zoomOut,
    zoomReset: zoomReset,
    hardReload: hardReload,
    runClearCache: runClearCache,
    clearCacheMacro: CLEAR_CACHE_MACRO,
    resetGesture: function () {
      state.fingers = {};
      state.fingerCount = 0;
      state.gesture = "idle";
      state.awaitingHold = false;
      state.moved = false;
      state.lastTapAt = 0;
      state.tapArmedUntil = 0;
      if (state.buttonMask) sendAtCursor(0);
    },
    getZoom: function () {
      return { zoom: state.zoom, panX: state.panX, panY: state.panY };
    },
    _resetFbCursor: function () {
      state.cursorInited = false;
      state.fbW = 0;
      state.fbH = 0;
      state.cursor.x = 0;
      state.cursor.y = 0;
      state.pointerPrimed = false;
    },
    _debug: function () {
      return {
        mode: state.mode,
        gesture: state.gesture,
        awaitingHold: state.awaitingHold,
        lastTapAt: state.lastTapAt,
        tapArmedUntil: state.tapArmedUntil,
        moved: state.moved,
        buttonMask: state.buttonMask,
        cursor: { x: state.cursor.x, y: state.cursor.y },
        cursorInited: state.cursorInited,
        fbW: state.fbW,
        fbH: state.fbH,
        reverseScroll: state.reverseScroll,
        scrollSpeed: state.scrollSpeed,
        fingerCount: state.fingerCount,
        toolbarCollapsed: state.toolbarCollapsed,
        version: VERSION
      };
    },
    BTN_LEFT: BTN_LEFT,
    BTN_RIGHT: BTN_RIGHT,
    BTN_WHEEL_UP: BTN_WHEEL_UP,
    BTN_WHEEL_DOWN: BTN_WHEEL_DOWN,
    XK_BackSpace: XK_BackSpace,
    XK_Tab: XK_Tab,
    XK_Return: XK_Return,
    XK_Left: XK_Left,
    XK_Up: XK_Up,
    XK_Right: XK_Right,
    XK_Down: XK_Down,
    XK_Control_L: XK_Control_L
  };

  window.FirefoxTrackpad = api;

  if (document.readyState === "loading") {
    listen(document, "DOMContentLoaded", function () {
      init();
    }, false, "domready");
  } else {
    init();
  }
})();
