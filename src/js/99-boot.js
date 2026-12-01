/* =========================================================
   Boot
   ========================================================= */
applyTheme(); applyDensity();
updateNavPerms(); renderProfileBtn(); renderPreviewBar();
const hv = location.hash.slice(1);
show(VIEWS[hv] ? hv : 'overview');
refresh();
restartLive();
