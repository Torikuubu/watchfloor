
/* =========================================================
   Simulated-data banner: always visible until the viewer hides it.
   The "Simulated data" note in the side rail stays visible and brings it back.
   ========================================================= */
function setSimBanner(show){
  $('#simBanner').hidden = !show;
  $('#simToggle').setAttribute('aria-expanded', String(show));
  store.set('simBannerHidden', !show);
}
$('#simBannerHide').addEventListener('click', () => setSimBanner(false));
$('#simToggle').addEventListener('click', () => setSimBanner($('#simBanner').hidden));
setSimBanner(!store.get('simBannerHidden', false));
