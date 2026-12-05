#!/bin/sh
# Inject the Firefox Trackpad trackpad overlay into jlesage/docker-baseimage-gui noVNC.
# Bind-mounted to /etc/cont-init.d/90-trackpad-overlay.sh and run at container start.
# Source files are bind-mounted at /opt/trackpad-overlay.
#
# Idempotent: safe to run on every start. Re-copies JS/CSS/icons so updates apply.
# Does not change VNC, Firefox, or network config.
#
# Non-fatal by design: an overlay problem must never stop the firefox container.
set -u

MARKER="firefox-trackpad-overlay"
SRC="${TRACKPAD_OVERLAY_SRC:-/opt/trackpad-overlay}"
NOVNC="${NOVNC_ROOT:-/opt/noVNC}"
INDEX="${NOVNC}/index.html"
# jlesage nginx serves favicon / apple-touch-icon / android-chrome / mstile
# from this directory, not the noVNC web root. Files copied only to $NOVNC 404.
ICON_DIR="${NOVNC}/app/images/icons"

echo "trackpad-overlay: starting"

if [ ! -d "${SRC}" ]; then
    echo "ERROR: overlay source not found at ${SRC}"
    echo "Bind-mount the trackpad-overlay directory to /opt/trackpad-overlay:ro"
    exit 0
fi

if [ ! -f "${INDEX}" ]; then
    echo "ERROR: noVNC index not found at ${INDEX}"
    exit 0
fi

copy_file() {
    _from="$1"
    _to="$2"
    if [ ! -f "${_from}" ]; then
        echo "trackpad-overlay WARNING: missing ${_from}, skipping overlay"
        exit 0
    fi
    cp -f "${_from}" "${_to}"
    chmod 644 "${_to}" || true
}

# Optional copy: never aborts the rest of the injector.
copy_opt() {
    _from="$1"
    _to="$2"
    if [ ! -f "${_from}" ]; then
        echo "trackpad-overlay: optional ${_from} not present, skipping"
        return 0
    fi
    # If the destination directory is missing, skip rather than fail.
    _dir="${_to%/*}"
    if [ ! -d "${_dir}" ]; then
        echo "trackpad-overlay WARNING: dest dir ${_dir} missing, not copying ${_from}"
        return 0
    fi
    cp -f "${_from}" "${_to}"
    chmod 644 "${_to}" || true
}

copy_file "${SRC}/trackpad.js" "${NOVNC}/trackpad.js"
copy_file "${SRC}/trackpad.css" "${NOVNC}/trackpad.css"

# Also leave copies in the web root (harmless; nginx does not serve icon URLs from here).
copy_opt "${SRC}/apple-touch-icon-180.png" "${NOVNC}/apple-touch-icon-180.png"
copy_opt "${SRC}/apple-touch-icon-180.png" "${NOVNC}/apple-touch-icon.png"
copy_opt "${SRC}/android-chrome-192.png" "${NOVNC}/android-chrome-192.png"
copy_opt "${SRC}/android-chrome-512.png" "${NOVNC}/android-chrome-512.png"
if [ -f "${SRC}/firefox-trackpad.webmanifest" ]; then
    copy_file "${SRC}/firefox-trackpad.webmanifest" "${NOVNC}/site.webmanifest"
fi

# The URLs that index.html, the manifest, and Safari itself request.
if [ -d "${ICON_DIR}" ]; then
    echo "trackpad-overlay: installing icons into ${ICON_DIR}"
    # iOS / Safari Add to Home Screen (index href + default /apple-touch-icon.png fetch)
    copy_opt "${SRC}/apple-touch-icon-180.png" "${ICON_DIR}/apple-touch-icon-180.png"
    copy_opt "${SRC}/apple-touch-icon-180.png" "${ICON_DIR}/apple-touch-icon.png"
    copy_opt "${SRC}/apple-touch-icon-180.png" "${ICON_DIR}/apple-touch-icon-precomposed.png"
    copy_opt "${SRC}/apple-touch-icon-180.png" "${ICON_DIR}/apple-touch-icon-180x180.png"
    copy_opt "${SRC}/apple-touch-icon-180.png" "${ICON_DIR}/apple-touch-icon-180x180-precomposed.png"
    # Manifest icons (our names + jlesage's 192x192 / 512x512 names)
    copy_opt "${SRC}/android-chrome-192.png" "${ICON_DIR}/android-chrome-192.png"
    copy_opt "${SRC}/android-chrome-192.png" "${ICON_DIR}/android-chrome-192x192.png"
    if [ -f "${SRC}/android-chrome-512.png" ]; then
        copy_opt "${SRC}/android-chrome-512.png" "${ICON_DIR}/android-chrome-512.png"
        copy_opt "${SRC}/android-chrome-512.png" "${ICON_DIR}/android-chrome-512x512.png"
    elif [ -f "${SRC}/android-chrome-512x512.png" ]; then
        copy_opt "${SRC}/android-chrome-512x512.png" "${ICON_DIR}/android-chrome-512.png"
        copy_opt "${SRC}/android-chrome-512x512.png" "${ICON_DIR}/android-chrome-512x512.png"
    fi
    # Browser tab icon
    copy_opt "${SRC}/favicon.ico" "${ICON_DIR}/favicon.ico"
else
    echo "trackpad-overlay WARNING: ${ICON_DIR} missing; icon URLs may 404"
fi

# Backup original index once per container filesystem (survives restart, not recreate).
if [ ! -f "${INDEX}.pre-trackpad" ]; then
    cp -f "${INDEX}" "${INDEX}.pre-trackpad"
fi

if grep -q "${MARKER}" "${INDEX}"; then
    echo "trackpad-overlay: index.html already patched"
else
    echo "trackpad-overlay: patching index.html"

    # Expose the ES-module UI object so classic trackpad.js can use UI.rfb.
    # jlesage index.html (rootfs/opt/noVNC/index.html) has: UI.start();
    if grep -q 'window.UI = UI' "${INDEX}"; then
        :
    else
        sed -i 's/UI\.start();/window.UI = UI; UI.start();/' "${INDEX}"
    fi

    # PWA title for iPhone home screen.
    sed -i 's/<title>APP_NAME<\/title>/<title>Firefox Trackpad<\/title>/' "${INDEX}"
    sed -i 's/apple-mobile-web-app-title" content="APP_NAME"/apple-mobile-web-app-title" content="Firefox Trackpad"/' "${INDEX}"

    if ! grep -q 'apple-mobile-web-app-capable' "${INDEX}"; then
        sed -i 's|<meta charset="utf-8">|<meta charset="utf-8">\n    <meta name="apple-mobile-web-app-capable" content="yes">|' "${INDEX}"
    fi

    sed -i 's|href="apple-touch-icon.png|href="apple-touch-icon-180.png|' "${INDEX}"

    # Inject CSS + JS with UNIQUE_VERSION so nginx sub_filter cache-busts them.
    # Insert immediately before </head> / </body>.
    awk -v marker="${MARKER}" '
        /<\/head>/ && !done_css {
            print "    <!-- " marker " -->"
            print "    <link rel=\"stylesheet\" href=\"trackpad.css?v=UNIQUE_VERSION\">"
            done_css=1
        }
        /<\/body>/ && !done_js {
            print "    <!-- " marker " -->"
            print "    <script src=\"trackpad.js?v=UNIQUE_VERSION\"></script>"
            done_js=1
        }
        { print }
    ' "${INDEX}" > "${INDEX}.tmp"
    mv "${INDEX}.tmp" "${INDEX}"
fi

# Icon links v2 (idempotent, runs even when index.html was patched earlier):
# absolute, query-free apple-touch-icon URLs with sizes, plus precomposed.
if ! grep -q 'ffpad-icons-v2' "${INDEX}"; then
    echo "trackpad-overlay: rewriting apple-touch-icon links (v2)"
    awk '
        /rel="apple-touch-icon/ { next }
        /rel="manifest"/ && !done {
            print "    <!-- ffpad-icons-v2 -->"
            print "    <link rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"/apple-touch-icon.png\">"
            print "    <link rel=\"apple-touch-icon-precomposed\" sizes=\"180x180\" href=\"/apple-touch-icon-precomposed.png\">"
            done=1
        }
        { print }
    ' "${INDEX}" > "${INDEX}.tmp" && mv "${INDEX}.tmp" "${INDEX}"
fi

# Icon links v3 (idempotent): inline data: URI apple-touch-icon as the PRIMARY
# icon, so iOS "Add to Home Screen" works even when the home CA cert is not
# fully trusted (iOS skips subresource icon fetches over untrusted TLS).
# File links stay as fallbacks (sizes removed so the data URI wins).
if ! grep -q 'ffpad-icons-v3' "${INDEX}" && [ -f "${SRC}/apple-touch-icon-180.png" ]; then
    echo "trackpad-overlay: adding inline data: apple-touch-icon (v3)"
    _b64="$(base64 -w 0 "${SRC}/apple-touch-icon-180.png" 2>/dev/null || base64 "${SRC}/apple-touch-icon-180.png" | tr -d '\n')"
    awk -v b64="${_b64}" '
        /rel="apple-touch-icon/ && !done {
            print "    <!-- ffpad-icons-v3 -->"
            print "    <link rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"data:image/png;base64," b64 "\">"
            done=1
        }
        /rel="apple-touch-icon/ && /href="\// { sub(/ sizes="180x180"/, "") }
        { print }
    ' "${INDEX}" > "${INDEX}.tmp" && mv "${INDEX}.tmp" "${INDEX}"
fi

# Remote resize on touch devices (ffpad-resize-v1, idempotent): instead of
# letterbox-scaling the fixed 430x900 display, ask Xvnc to resize the X
# display to the phone's exact viewport, so the whole Firefox window fits the
# phone width with no clipping (works in Safari tabs, Home Screen app, rotation).
UIJS="${NOVNC}/app/ui.js"
if [ -f "${UIJS}" ] && ! grep -q 'ffpad-resize-v1' "${UIJS}"; then
    if grep -q "UI.initSetting('resize', resize);" "${UIJS}"; then
        echo "trackpad-overlay: touch devices use remote resize (v1)"
        sed -i "s|UI.initSetting('resize', resize);|if (isTouchDevice) { resize = 'remote'; } /* ffpad-resize-v1 */ UI.initSetting('resize', resize); if (isTouchDevice \&\& WebUtil.getConfigVar('resize') === null) { WebUtil.setSetting('resize', 'remote'); }|" "${UIJS}"
    else
        echo "trackpad-overlay WARNING: ui.js resize init not found; leaving scale mode"
    fi
fi

if grep -q 'trackpad.js' "${INDEX}" && grep -q 'window.UI = UI' "${INDEX}"; then
    echo "trackpad-overlay: injection OK"
else
    echo "ERROR: index.html patch did not stick"
    exit 0
fi

echo "trackpad-overlay: done"
