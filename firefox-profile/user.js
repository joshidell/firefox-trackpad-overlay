// ffpad-narrow: enable userChrome.css so the window fits a phone-width display
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
// ffpad-cache: "Clear browsing data" dialog defaults to CACHE ONLY, time range Everything.
// Cookies/site data (logins), history, form data, passwords, site settings stay unchecked.
user_pref("privacy.sanitize.cpd.hasMigratedToNewPrefs2", true);
user_pref("privacy.sanitize.cpd.hasMigratedToNewPrefs3", true);
user_pref("privacy.sanitize.timeSpan", 0);
user_pref("privacy.clearHistory.cache", true);
user_pref("privacy.clearHistory.cookiesAndStorage", false);
user_pref("privacy.clearHistory.historyFormDataAndDownloads", false);
user_pref("privacy.clearHistory.browsingHistoryAndDownloads", false);
user_pref("privacy.clearHistory.formdata", false);
user_pref("privacy.clearHistory.siteSettings", false);
user_pref("privacy.cpd.cache", true);
user_pref("privacy.cpd.cookies", false);
user_pref("privacy.cpd.history", false);
user_pref("privacy.cpd.formdata", false);
user_pref("privacy.cpd.downloads", false);
user_pref("privacy.cpd.sessions", false);
user_pref("privacy.cpd.passwords", false);
user_pref("privacy.cpd.offlineApps", false);
user_pref("privacy.cpd.siteSettings", false);
// ffpad-session: reopen previous tabs after a container restart
user_pref("browser.startup.page", 3);
user_pref("browser.sessionstore.resume_from_crash", true);
// ffpad-widefit: mobile-style viewport — pages without a meta viewport lay out at desktopWidth and are scaled down to fit the phone width
user_pref("dom.meta-viewport.enabled", true);
user_pref("apz.allow_zooming", true);
user_pref("apz.allow_zooming_out", true);
user_pref("browser.viewport.desktopWidth", 600);
user_pref("widget.gtk.overlay-scrollbars.enabled", true);
