# AGENTS.md: install firefox-trackpad-overlay end to end

For an AI assistant installing the overlay on a host that already runs the `jlesage/firefox` container. Run each **Verify** before moving on. Read the Disclaimer in [README.md](README.md) first.

## Ground rules

- Touch only the `firefox` service. Do not recreate, restart or edit any other container, stack, VPN, reverse proxy or share. Ask the owner before recreating the `firefox` container (open tabs are restored by session restore, but a download or login in progress would be interrupted).
- Never change the VNC password, nginx or network settings as part of this.
- Do not paste the owner's Firefox profile contents, cookies or logins into chat.
- Do not expose the web UI to the internet.
- If a check fails twice for the same reason, stop and report the log lines.

## 1. Prerequisites

| Item | Check |
|---|---|
| A running `jlesage/firefox` container (note its compose service name) | `docker compose ps` |
| Its web UI reachable from the phone (LAN or VPN), e.g. `https://<host>:5800` | open it in a desktop browser |
| A host directory for the overlay files | `mkdir -p <dir>` |
| Node 18+ and Chrome, only to run the tests | `node --version`, `google-chrome --version` |

## 2. Get the files and test them (optional but recommended)

```bash
git clone https://github.com/joshidell/firefox-trackpad-overlay.git <dir>
cd <dir> && chmod 755 90-trackpad-overlay.sh
mkdir -p /tmp/pwcore && (cd /tmp/pwcore && npm init -y >/dev/null && npm i playwright-core)
node test/run-tests.mjs 2>&1 | tail -15
```

**Verify:** `ALL PASSED`. A line saying WebKit is skipped is fine.

The script must have LF line endings and the shebang `#!/bin/sh`, and the host copy must be executable (some NAS copy tools drop the bit).

## 3. Add the mounts

Edit the compose file of the `firefox` service and add exactly these two volume lines (use the real `<dir>`):

```yaml
      - <dir>:/opt/trackpad-overlay:ro
      - <dir>/90-trackpad-overlay.sh:/etc/cont-init.d/90-trackpad-overlay.sh:ro
```

Do not mount anything over `/opt/noVNC` as a whole, and do not set the container's root filesystem read-only (the script writes into `/opt/noVNC`).

## 4. Apply to the firefox container only

```bash
docker compose up -d --force-recreate firefox
docker compose logs firefox 2>&1 | grep -E 'trackpad-overlay|90-trackpad'
```

**Verify:** you see `trackpad-overlay: patching index.html`, `injection OK` and `done`, and `90-trackpad-overlay.sh: terminated successfully`. On later restarts you see `index.html already patched`.

In-container check: `docker compose exec firefox grep -c 'window.UI = UI' /opt/noVNC/index.html` prints `1`.

## 5. Phone check

Open the web UI in iPhone Safari (accept the certificate warning once if it uses a self-signed certificate). A toolbar with Trackpad/Touch, Keyboard, Paste and a gear appears at the bottom. Drag to move the cursor, tap to click. Share, **Add to Home Screen** for the app.

**Verify:** the cursor moves and a tap opens a link in the remote Firefox.

## 6. Optional Firefox profile tweaks

```bash
docker compose exec firefox ls /config/profile        # find the profile folder
```

Append `firefox-profile/user.js` to the profile's `user.js` (back the original up first) and put `userChrome.css` in `<profile>/chrome/`, then `docker compose restart firefox`. To undo, restore the backup and delete the file.

## How it hooks in (for maintenance)

jlesage's noVNC loads `app/ui.js` as an ES module and keeps the connection in `UI.rfb`; `UI` is not global. The init script rewrites `index.html` once so `window.UI = UI` is set, then adds `trackpad.css` and `trackpad.js`. The overlay sends pointer input with `rfb._sendMouse(x, y, mask)` (noVNC 1.7 has no public pointer API), keys with `rfb.sendKey`, and paste with `rfb.clipboardPasteFrom`. If an image upgrade changes these, the harness in `test/` is the place to adapt first.

## Rollback

Remove the two volume lines and recreate only the `firefox` service: `docker compose up -d --force-recreate firefox`. `/opt/noVNC` comes back stock; `/config` is untouched.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No `trackpad-overlay` lines in the log | The script is not mounted at `/etc/cont-init.d/90-trackpad-overlay.sh`, or is not executable on the host |
| `overlay source not found` | The directory is not mounted at `/opt/trackpad-overlay` |
| Toolbar missing after an image upgrade | Recreate once (`--force-recreate`) so the fresh `index.html` is patched; if it still fails, noVNC internals changed (see above) |
| Old files after an update | Restart the container; the script re-copies JS/CSS/icons each start |
| Home-screen icon or name stale | Remove the app from the home screen and add it again |
