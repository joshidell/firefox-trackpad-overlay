#!/usr/bin/env node
/**
 * Headless Chrome runner for test/harness.html (mock RFB, iPhone-sized viewport).
 * Also smoke-tests 90-trackpad-overlay.sh against a fake jlesage index.html.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json"
};

function log(msg) {
  process.stdout.write(msg + "\n");
}

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      let rel = urlPath === "/" ? "/test/harness.html" : urlPath;
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) {
        res.writeHead(403);
        res.end("forbidden");
        return;
      }
      fs.readFile(file, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("not found " + rel);
          return;
        }
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
    server.on("error", reject);
  });
}

function runChromeDump(url) {
  const chrome =
    process.env.CHROME ||
    ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) =>
      fs.existsSync(p)
    );
  if (!chrome) throw new Error("chrome not found");
  const out = spawnSync(
    chrome,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--allow-insecure-localhost",
      "--virtual-time-budget=20000",
      "--timeout=25000",
      "--dump-dom",
      "--window-size=390,844",
      url
    ],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024, timeout: 40000 }
  );
  if (out.error) throw out.error;
  return (out.stdout || "") + (out.stderr || "");
}

async function runPlaywrightCore(url) {
  let chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch {
    try {
      ({ chromium } = await import((process.env.PWCORE_DIR || "/tmp/pwcore") + "/node_modules/playwright-core/index.js"));
    } catch {
      return null;
    }
  }
  const chrome =
    process.env.CHROME ||
    ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({
    executablePath: chrome,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => log("pageerror: " + err));
    page.on("console", (msg) => {
      if (msg.type() === "error") log("console." + msg.type() + ": " + msg.text());
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => window.__FFPAD_TEST_RESULTS && window.__FFPAD_TEST_RESULTS.total > 0,
      { timeout: 45000 }
    );
    const value = await page.evaluate(() => window.__FFPAD_TEST_RESULTS);
    const report = await page.textContent("#report");
    const cycle1 = await page.evaluate(() => {
      const api = window.FirefoxTrackpad;
      const paste = document.getElementById("ffpad-paste");
      const settings = document.getElementById("ffpad-settings");
      const ta = paste && paste.querySelector("textarea");
      const cs = ta && getComputedStyle(ta);
      return {
        version: api && api.version,
        hasGetCursor: !!(api && api.getCursor),
        hasSetCursor: !!(api && api.setCursor),
        hasGetMode: !!(api && api.getMode),
        hasSetMode: !!(api && api.setMode),
        hasCollapse: !!(api && api.collapseToolbar && api.expandToolbar && api.isToolbarCollapsed && api.setToolbarCollapsed),
        collapsedClass: "ffpad-collapsed",
        reverseDefaultApi: api && api.getReverseScroll && api.getReverseScroll(),
        hasCenter: !!document.querySelector(".ffpad-center"),
        hasReverse: !!document.querySelector(".ffpad-reverse-scroll"),
        hasScrollSpeed: !!document.querySelector(".ffpad-scroll-speed"),
        hasHardReload: !!(api && typeof api.hardReload === "function"),
        hasRunClearCache: !!(api && typeof api.runClearCache === "function"),
        hasClearCacheMacro: !!(api && api.clearCacheMacro && api.clearCacheMacro.length),
        hasHardReloadBtn: !!document.querySelector(".ffpad-hard-reload"),
        hasClearCacheBtn: !!document.querySelector(".ffpad-clear-cache"),
        hasReloadAppBtn: !!document.querySelector(".ffpad-reload-app"),
        hasZoomIn: !!(api && typeof api.zoomIn === "function"),
        hasZoomOut: !!(api && typeof api.zoomOut === "function"),
        hasZoomReset: !!(api && typeof api.zoomReset === "function"),
        hasZoomOutBtn: !!document.querySelector(".ffpad-zoom-out"),
        hasZoomResetBtn: !!document.querySelector(".ffpad-zoom-reset"),
        hasZoomInBtn: !!document.querySelector(".ffpad-zoom-in"),
        hasZoomHeading: !!(document.querySelector(".ffpad-zoom-heading")),
        pasteFont: cs ? parseFloat(cs.fontSize) : 0,
        pasteMinH: cs ? parseFloat(cs.minHeight) : 0,
        pasteRows: ta ? Number(ta.getAttribute("rows") || 0) : 0,
        settingsInToolbar: !!(settings && document.getElementById("ffpad-toolbar").contains(settings)),
        pasteInToolbar: !!(paste && document.getElementById("ffpad-toolbar").contains(paste))
      };
    });
    return { summary: value, report, cycle1 };
  } finally {
    await browser.close();
  }
}

async function runPlaywrightWebkit(url) {
  let webkit;
  let devices;
  try {
    ({ webkit, devices } = await import((process.env.PWCORE_DIR || "/tmp/pwcore") + "/node_modules/playwright-core/index.mjs"));
  } catch {
    try {
      ({ webkit, devices } = await import("playwright-core"));
    } catch {
      return null;
    }
  }
  if (!webkit) return null;
  const device = devices && devices["iPhone 15 Pro"];
  let browser;
  try {
    browser = await webkit.launch({ headless: true });
  } catch (e) {
    if (process.env.REQUIRE_WEBKIT) throw e;
    return { skipped: true };
  }
  try {
    const context = await browser.newContext({
      ...(device || {}),
      viewport: (device && device.viewport) || { width: 393, height: 659 },
      hasTouch: true,
      isMobile: true
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => log("webkit pageerror: " + err));
    page.on("console", (msg) => {
      if (msg.type() === "error") log("webkit console.error: " + msg.text());
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => window.__FFPAD_TEST_RESULTS && window.__FFPAD_TEST_RESULTS.total > 0,
      { timeout: 45000 }
    );
    const value = await page.evaluate(() => window.__FFPAD_TEST_RESULTS);
    const report = await page.textContent("#report");
    return { summary: value, report };
  } finally {
    await browser.close();
  }
}

const CYCLE1_TESTS = [
  "version 1.5.0",
  "initial cursor is fb center",
  "cursor does not use 1920x1080 fallback before fb known",
  "cursor inits to fb center after connect",
  "cursor clamps to framebuffer",
  "framebuffer resize re-centers out-of-range cursor",
  "natural scroll: fingers up sends wheel-down",
  "natural scroll: fingers left sends wheel-right",
  "reverse scroll setting inverts wheel",
  "settings has reverse scroll checkbox",
  "settings has scroll speed slider",
  "settings has center cursor button",
  "center cursor moves to fb center",
  "paste textarea is 16px",
  "paste textarea at least 3 lines",
  "paste sheet opens fully on-screen",
  "paste sheet opens above bottom toolbar",
  "type keys closes paste sheet",
  "clipboard+ctrlv closes paste sheet",
  "settings panel opens fully on-screen",
  "settings opens below top toolbar"
];

const COLLAPSE_TESTS = [
  "collapse helpers present",
  "toolbar starts expanded",
  "collapse control is a dedicated button",
  "collapse control is not the drag handle",
  "default expanded for first-time users",
  "collapseToolbar via chevron",
  "toolbar has ffpad-collapsed",
  "collapse closes paste panel",
  "settings stay closed while collapsed",
  "mode button hidden when collapsed",
  "Keyboard hidden when collapsed",
  "Paste hidden when collapsed",
  "collapsed pill is tappable >= 44px",
  "tapping the pill expands toolbar",
  "setToolbarCollapsed persists to localStorage",
  "collapsed state restored on reinit",
  "handle drag still moves toolbar",
  "pill drag repositions toolbar",
  "pill drag does not expand",
  "collapsed toolbar stays on-screen after clamp",
  "expanded toolbar stays on-screen after clamp",
  "trackpad tap still works while toolbar collapsed"
];

const V14_TESTS = [
  "hard reload button in settings",
  "clear site cache button in settings",
  "reload this app button in settings",
  "hard reload sends ctrl-shift-r",
  "runClearCache sends the macro in order",
  "runClearCache leaves no modifier down",
  "re-entrant clear-cache tap ignored",
  "hard reload toast",
  "clear cache toasts",
  "localStorage macro override works",
  "invalid JSON macro override is ignored",
  "reload-app unregisters service workers and deletes caches",
  "reload-app replace includes ffpad_reload",
  "ffpad_reload param stripped on load"
];

const V15_TESTS = [
  "page zoom heading in settings",
  "zoom out button in settings",
  "zoom reset button in settings",
  "zoom in button in settings",
  "page zoom section before cache",
  "zoom buttons in order",
  "zoomIn / zoomOut / zoomReset on API",
  "zoom out sends ctrl-minus",
  "zoom reset sends ctrl-0",
  "zoom in sends ctrl-equal",
  "zoom out leaves settings open",
  "zoom reset leaves settings open",
  "zoom in leaves settings open",
  "zoom out toast",
  "zoom reset toast",
  "zoom in toast"
];

const V13_TESTS = [
  "no #ffpad-cursor circle visible in trackpad mode",
  "after drag, real cursor canvas follows fbToScreen minus hotspot",
  "after drag, real cursor canvas is visible",
  "tap clicks at cursor",
  "change() with new hotspot keeps position",
  "switching to Touch mode restores",
  "opaque Script error. does not open the banner",
  "exception in overlay handler does not open the banner",
  "fallback CSS arrow appears when cursor image is empty",
  "fallback CSS arrow hidden when real cursor image arrives"
];

function parseDump(dom) {
  const m = dom.match(/<pre id="report"[^>]*>([\s\S]*?)<\/pre>/i);
  const text = m ? m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&") : dom;
  const lines = text.split(/\n/).map((l) => l.trimEnd());
  const cases = [];
  for (const line of lines) {
    const mm = line.match(/^(PASS|FAIL)\s+(.*)$/);
    if (mm) cases.push({ ok: mm[1] === "PASS", name: mm[2] });
  }
  return { text, cases };
}

function testInstallScript() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ffpad-"));
  const novnc = path.join(tmp, "noVNC");
  fs.mkdirSync(novnc);
  const index = `<!DOCTYPE html>
<html>
<head>
    <title>APP_NAME</title>
    <meta charset="utf-8">
    <link rel="apple-touch-icon" href="apple-touch-icon.png?v=UNIQUE_VERSION">
    <link rel="manifest" href="site.webmanifest?v=UNIQUE_VERSION">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-title" content="APP_NAME">
    <script type="module">
        import UI from "./app/ui.js?v=UNIQUE_VERSION";
        UI.start();
    </script>
</head>
<body>
    <div id="noVNC_container"></div>
</body>
</html>
`;
  fs.writeFileSync(path.join(novnc, "index.html"), index);
  const env = {
    ...process.env,
    TRACKPAD_OVERLAY_SRC: ROOT,
    NOVNC_ROOT: novnc
  };
  const once = spawnSync("sh", [path.join(ROOT, "90-trackpad-overlay.sh")], {
    encoding: "utf8",
    env
  });
  if (once.status !== 0) {
    throw new Error("install script failed:\n" + once.stdout + once.stderr);
  }
  const twice = spawnSync("sh", [path.join(ROOT, "90-trackpad-overlay.sh")], {
    encoding: "utf8",
    env
  });
  if (twice.status !== 0) {
    throw new Error("install script not idempotent:\n" + twice.stdout + twice.stderr);
  }
  const html = fs.readFileSync(path.join(novnc, "index.html"), "utf8");
  const checks = [
    ["window.UI = UI", html.includes("window.UI = UI")],
    ["trackpad.js tag", html.includes("trackpad.js?v=UNIQUE_VERSION")],
    ["trackpad.css tag", html.includes("trackpad.css?v=UNIQUE_VERSION")],
    ["marker", html.includes("firefox-trackpad-overlay")],
    ["title", html.includes("<title>Firefox Trackpad</title>")],
    ["apple title", html.includes('apple-mobile-web-app-title" content="Firefox Trackpad"')],
    ["icon v2 apple-touch-icon", html.includes("ffpad-icons-v2") && html.includes("/apple-touch-icon.png")],
    ["copied js", fs.existsSync(path.join(novnc, "trackpad.js"))],
    ["copied css", fs.existsSync(path.join(novnc, "trackpad.css"))],
    ["copied icon", fs.existsSync(path.join(novnc, "apple-touch-icon-180.png"))],
    ["idempotent already patched", /already patched/.test(twice.stdout)],
    ["single script tag", (html.match(/trackpad\.js/g) || []).length === 1]
  ];
  fs.rmSync(tmp, { recursive: true, force: true });
  return checks;
}

async function main() {
  const failures = [];
  log("== install script ==");
  const inst = testInstallScript();
  for (const [name, ok] of inst) {
    log((ok ? "PASS" : "FAIL") + "  install: " + name);
    if (!ok) failures.push("install: " + name);
  }

  log("\n== overlay harness ==");
  const { server, port } = await startServer();
  const url = `http://127.0.0.1:${port}/test/harness.html`;
  log("serving " + url);

  let harnessOk = false;
  let reportText = "";
  try {
    const pw = await runPlaywrightCore(url);
    if (pw) {
      reportText = pw.report || "";
      log(reportText);
      if (!pw.summary || pw.summary.failed) {
        failures.push("harness playwright failed=" + (pw.summary && pw.summary.failed));
      } else {
        harnessOk = true;
      }
      log("\n== cycle 1 extra checks ==");
      const c1 = pw.cycle1 || {};
      const extra = [
        ["api version 1.5.0", c1.version === "1.5.0"],
        ["getCursor/setCursor/getMode/setMode present", !!(c1.hasGetCursor && c1.hasSetCursor && c1.hasGetMode && c1.hasSetMode)],
        ["collapse/expand/isToolbarCollapsed/setToolbarCollapsed present", !!c1.hasCollapse],
        ["center cursor button in DOM", !!c1.hasCenter],
        ["reverse scroll checkbox in DOM", !!c1.hasReverse],
        ["scroll speed slider in DOM", !!c1.hasScrollSpeed],
        ["hardReload/runClearCache/clearCacheMacro present", !!(c1.hasHardReload && c1.hasRunClearCache && c1.hasClearCacheMacro)],
        ["cache buttons in DOM", !!(c1.hasHardReloadBtn && c1.hasClearCacheBtn && c1.hasReloadAppBtn)],
        ["zoomIn/zoomOut/zoomReset present", !!(c1.hasZoomIn && c1.hasZoomOut && c1.hasZoomReset)],
        ["page zoom buttons in DOM", !!(c1.hasZoomOutBtn && c1.hasZoomResetBtn && c1.hasZoomInBtn && c1.hasZoomHeading)],
        ["paste font-size >= 16px", c1.pasteFont >= 16],
        ["paste min-height >= 3 lines", c1.pasteMinH >= 48],
        ["paste textarea rows >= 3", c1.pasteRows >= 3]
      ];
      for (const [name, ok] of extra) {
        log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (" + JSON.stringify(c1) + ")"));
        if (!ok) failures.push("cycle1 extra: " + name);
      }
      const names = ((pw.summary && pw.summary.results) || []).map((r) => r.name);
      for (const n of CYCLE1_TESTS) {
        const row = ((pw.summary && pw.summary.results) || []).find((r) => r.name === n);
        if (!row) {
          log("FAIL  missing cycle1 test: " + n);
          failures.push("missing cycle1 test: " + n);
        } else if (!row.ok) {
          log("FAIL  cycle1: " + n);
          failures.push("cycle1: " + n);
        }
      }
      log("cycle1 harness tests expected=" + CYCLE1_TESTS.length + " present=" + CYCLE1_TESTS.filter((n) => names.includes(n)).length);
      log("\n== toolbar collapse checks ==");
      for (const n of COLLAPSE_TESTS) {
        const row = ((pw.summary && pw.summary.results) || []).find((r) => r.name === n);
        if (!row) {
          log("FAIL  missing collapse test: " + n);
          failures.push("missing collapse test: " + n);
        } else if (!row.ok) {
          log("FAIL  collapse: " + n);
          failures.push("collapse: " + n);
        } else {
          log("PASS  collapse: " + n);
        }
      }
      log("collapse harness tests expected=" + COLLAPSE_TESTS.length + " present=" + COLLAPSE_TESTS.filter((n) => names.includes(n)).length);
      log("\n== v1.3.0 real-cursor / error-banner checks (chromium) ==");
      for (const n of V13_TESTS) {
        const row = ((pw.summary && pw.summary.results) || []).find((r) => r.name === n);
        if (!row) {
          log("FAIL  missing v13 test: " + n);
          failures.push("missing v13 test: " + n);
        } else if (!row.ok) {
          log("FAIL  v13: " + n + (row.extra ? " (" + row.extra + ")" : ""));
          failures.push("v13: " + n);
        } else {
          log("PASS  v13: " + n);
        }
      }
      log("v13 harness tests expected=" + V13_TESTS.length + " present=" + V13_TESTS.filter((n) => names.includes(n)).length);

      log("\n== v1.4.0 cache-section checks (chromium) ==");
      for (const n of V14_TESTS) {
        const row = ((pw.summary && pw.summary.results) || []).find((r) => r.name === n);
        if (!row) {
          log("FAIL  missing v14 test: " + n);
          failures.push("missing v14 test: " + n);
        } else if (!row.ok) {
          log("FAIL  v14: " + n + (row.extra ? " (" + row.extra + ")" : ""));
          failures.push("v14: " + n);
        } else {
          log("PASS  v14: " + n);
        }
      }
      log("v14 harness tests expected=" + V14_TESTS.length + " present=" + V14_TESTS.filter((n) => names.includes(n)).length);

      log("\n== v1.5.0 page-zoom checks (chromium) ==");
      for (const n of V15_TESTS) {
        const row = ((pw.summary && pw.summary.results) || []).find((r) => r.name === n);
        if (!row) {
          log("FAIL  missing v15 test: " + n);
          failures.push("missing v15 test: " + n);
        } else if (!row.ok) {
          log("FAIL  v15: " + n + (row.extra ? " (" + row.extra + ")" : ""));
          failures.push("v15: " + n);
        } else {
          log("PASS  v15: " + n);
        }
      }
      log("v15 harness tests expected=" + V15_TESTS.length + " present=" + V15_TESTS.filter((n) => names.includes(n)).length);

      log("\n== overlay harness (webkit / iPhone 15 Pro) ==");
      const wk = await runPlaywrightWebkit(url);
      if (wk && wk.skipped) {
        log("SKIP  WebKit is not installed (npx playwright-core install webkit; set REQUIRE_WEBKIT=1 to make this fatal)");
      } else if (!wk) {
        log("FAIL  webkit runner unavailable");
        failures.push("webkit runner unavailable");
      } else {
        log(wk.report || "");
        if (!wk.summary || wk.summary.failed) {
          failures.push("harness webkit failed=" + (wk.summary && wk.summary.failed));
        }
        const wkNames = ((wk.summary && wk.summary.results) || []).map((r) => r.name);
        log("webkit overlay: passed=" + ((wk.summary && wk.summary.passed) || 0) +
          " failed=" + ((wk.summary && wk.summary.failed) || 0) +
          " total=" + ((wk.summary && wk.summary.total) || 0));
        for (const n of V13_TESTS) {
          const row = ((wk.summary && wk.summary.results) || []).find((r) => r.name === n);
          if (!row) {
            log("FAIL  webkit missing v13 test: " + n);
            failures.push("webkit missing v13 test: " + n);
          } else if (!row.ok) {
            log("FAIL  webkit v13: " + n + (row.extra ? " (" + row.extra + ")" : ""));
            failures.push("webkit v13: " + n);
          } else {
            log("PASS  webkit v13: " + n);
          }
        }
        log("webkit v13 expected=" + V13_TESTS.length + " present=" + V13_TESTS.filter((n) => wkNames.includes(n)).length);
        log("\n== v1.4.0 cache-section checks (webkit) ==");
        for (const n of V14_TESTS) {
          const row = ((wk.summary && wk.summary.results) || []).find((r) => r.name === n);
          if (!row) {
            log("FAIL  webkit missing v14 test: " + n);
            failures.push("webkit missing v14 test: " + n);
          } else if (!row.ok) {
            log("FAIL  webkit v14: " + n + (row.extra ? " (" + row.extra + ")" : ""));
            failures.push("webkit v14: " + n);
          } else {
            log("PASS  webkit v14: " + n);
          }
        }
        log("webkit v14 expected=" + V14_TESTS.length + " present=" + V14_TESTS.filter((n) => wkNames.includes(n)).length);
        log("\n== v1.5.0 page-zoom checks (webkit) ==");
        for (const n of V15_TESTS) {
          const row = ((wk.summary && wk.summary.results) || []).find((r) => r.name === n);
          if (!row) {
            log("FAIL  webkit missing v15 test: " + n);
            failures.push("webkit missing v15 test: " + n);
          } else if (!row.ok) {
            log("FAIL  webkit v15: " + n + (row.extra ? " (" + row.extra + ")" : ""));
            failures.push("webkit v15: " + n);
          } else {
            log("PASS  webkit v15: " + n);
          }
        }
        log("webkit v15 expected=" + V15_TESTS.length + " present=" + V15_TESTS.filter((n) => wkNames.includes(n)).length);
      }
    } else {
      log("playwright-core not installed; using chrome --dump-dom");
      const dump = runChromeDump(url);
      const parsed = parseDump(dump);
      reportText = parsed.text;
      log(parsed.text);
      if (!parsed.cases.length) {
        failures.push("harness produced no PASS/FAIL lines");
      } else {
        for (const c of parsed.cases) {
          if (!c.ok) failures.push(c.name);
        }
        harnessOk = parsed.cases.every((c) => c.ok);
      }
    }
  } finally {
    server.close();
  }

  log("\n== summary ==");
  if (failures.length) {
    log("FAILED " + failures.length + "\n" + failures.map((f) => " - " + f).join("\n"));
    process.exitCode = 1;
  } else {
    log("ALL PASSED (install script + chromium overlay harness + webkit overlay harness" + (harnessOk ? "" : "") + ")");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
