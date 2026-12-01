
/* =========================================================
   Simulated-data banner: always visible until the viewer hides it.
   The "Sample data" chip in the top bar stays visible and brings it back.
   ========================================================= */
function setSimBanner(show){
  $('#simBanner').hidden = !show;
  $('#simChip').setAttribute('aria-expanded', String(show));
  store.set('simBannerHidden', !show);
}
$('#simBannerHide').addEventListener('click', () => setSimBanner(false));
$('#simChip').addEventListener('click', () => setSimBanner($('#simBanner').hidden));
setSimBanner(!store.get('simBannerHidden', false));
