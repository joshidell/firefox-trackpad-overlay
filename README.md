# firefox-trackpad-overlay

A phone-friendly **trackpad overlay** for the [`jlesage/firefox`](https://github.com/jlesage/docker-firefox) container (noVNC web UI). Open the container's web page on an iPhone and drive the remote Firefox like a laptop trackpad: drag to move a cursor, tap to click at the *cursor*, two fingers to scroll or right-click. It also adds a keyboard button, a paste helper, page zoom buttons, a cache-clearing macro, a phone-width Firefox window, and an installable home-screen app (PWA).

Nothing in the container image is modified: a small `cont-init.d` script injects the overlay into noVNC's `index.html` at container start, idempotently, and never blocks the container from starting.

## Disclaimer

- Provided "as is" under the MIT License, without warranty or liability of any kind.
- It only touches the noVNC web UI inside the container. Anyone who can open the page can use the browser, so keep the container on a LAN or VPN and set a VNC password; never expose it to the internet.
- Not affiliated with or endorsed by Mozilla, jlesage or noVNC. "Firefox" is a trademark of the Mozilla Foundation; the bundled "F" home-screen icon is a generic placeholder you can replace.
- Tested against `jlesage/firefox` with noVNC 1.7.x and iPhone Safari. Newer images may change noVNC internals the overlay relies on (see AGENTS.md, "How it hooks in").

**Setting this up with an AI assistant?** Point it at [AGENTS.md](AGENTS.md).

## Gestures

| Gesture | Action |
|---|---|
| One-finger drag | Move the remote cursor (accelerated; speed slider in the gear menu) |
| Tap | Left click at the cursor, not under the finger |
| Two-finger tap | Right click |
| Two-finger drag | Scroll wheel (direction and speed adjustable) |
| Double-tap, hold, drag | Click-drag / select text |
| Pinch | Zoom the local noVNC view |
| Keyboard button | Opens the iOS keyboard; keys go out as RFB key events |
| Paste | Paste into the box on the phone, then "Type keys" or "Clipboard + Ctrl+V" |
| Gear menu | Trackpad/Touch mode, speed, reverse scroll, page zoom (Ctrl+-, Ctrl+0, Ctrl+=), cache tools |

## What is in this repo

| Path | What it is |
|---|---|
| `trackpad.js`, `trackpad.css` | The overlay |
| `90-trackpad-overlay.sh` | Container-start injector (patches `index.html`, copies assets) |
| `firefox-trackpad.webmanifest`, `apple-touch-icon-180.png`, `android-chrome-192.png`, `android-chrome-512.png` | Home-screen app name and icons |
| `firefox-profile/user.js`, `firefox-profile/userChrome.css` | Optional Firefox settings: a window that fits a phone-width display, mobile-style viewport (wide pages shrink to fit), cache-only "clear data" defaults, session restore |
| `test/` | Headless-browser harness with a mock noVNC connection (161+ checks) and an install-script smoke test |

## Quick start

```bash
git clone https://github.com/joshidell/firefox-trackpad-overlay.git
cd firefox-trackpad-overlay
chmod 755 90-trackpad-overlay.sh
```

Add two read-only mounts to your existing `firefox` service (paths are examples):

```yaml
services:
  firefox:
    image: jlesage/firefox
    volumes:
      - /srv/firefox/config:/config
      - /srv/firefox-trackpad-overlay:/opt/trackpad-overlay:ro
      - /srv/firefox-trackpad-overlay/90-trackpad-overlay.sh:/etc/cont-init.d/90-trackpad-overlay.sh:ro
```

Recreate only that container, then check the logs for `trackpad-overlay: injection OK`:

```bash
docker compose up -d --force-recreate firefox
docker compose logs firefox 2>&1 | grep trackpad-overlay
```

On the phone: open the page in Safari, Share, **Add to Home Screen**.

Optional Firefox tweaks: copy `firefox-profile/user.js` and `userChrome.css` into the profile (`/config/profile/` and `/config/profile/chrome/` in the jlesage layout), then restart the container.

## Tests

```bash
mkdir -p /tmp/pwcore && cd /tmp/pwcore && npm init -y && npm i playwright-core   # once
cd firefox-trackpad-overlay && node test/run-tests.mjs
```

Needs Node 18+ and Google Chrome (`CHROME=/path/to/chrome` to override). The WebKit (iPhone-emulation) part runs only if Playwright's WebKit is installed (`npx playwright-core install webkit`, which needs system libraries); `REQUIRE_WEBKIT=1` makes it mandatory. Set `PWCORE_DIR` if you installed playwright-core elsewhere.

## License

MIT, see [LICENSE](LICENSE).
