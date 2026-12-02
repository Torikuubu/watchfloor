/* =========================================================
   Boot
   ========================================================= */
applyTheme(); applyDensity();
updateNavPerms(); renderProfileBtn(); renderPreviewBar();
const hv = location.hash.slice(1);
show(VIEWS[hv] ? hv : 'overview');
refresh();
restartLive();
// API mode: hear about other people's changes (07c-incident-store.js)
startLiveUpdates();
if (storageState.damaged) toast('Saved session could not be read', 'It was set aside and fresh sample data was loaded. See Preferences → Data & storage.', 'var(--crit)');
else if (storageState.restored && now() - storageState.restored > HR) toast(`Restored your session from ${fmtDur(now() - storageState.restored).trim()} ago`, 'Times have moved on, so more incidents may be past target. Preferences → Data & storage can start fresh.', 'var(--accent)');
else if (storageState.lastError) toast('Changes are not being saved', storageState.lastError, 'var(--crit)');
renderSaveState();
