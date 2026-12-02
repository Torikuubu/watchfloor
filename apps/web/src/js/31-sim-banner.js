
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

// In API mode the banner says where incidents and alerts come from. Text from the API is set with textContent.
(function apiBanner(){
  if (!API_MODE) return;
  const span = $('#simBanner span'), b = document.createElement('b');
  if (BOOT.error){
    b.textContent = 'The Watchfloor API could not be reached. ';
    span.replaceChildren(b, document.createTextNode('This page is showing its own sample data instead, and changes are not saved. Start the API and reload.'));
    $('#simBanner').classList.add('error');
    setSimBanner(true);
  } else {
    const src = (BOOT.workspace.sources || []).map(s => `${s.name} (${s.kind === 'sample' ? 'sample data' : 'live'})`).join(', ') || 'unknown';
    b.textContent = 'Incidents and alerts are stored by the Watchfloor API. ';
    span.replaceChildren(b, document.createTextNode(`Data source: ${src}. Everything shown comes from the server, and other people see changes live. The agents and the incident history are sample data until Wazuh is connected, and the live simulation is off.`));
  }
  $('#connTxt').textContent = dataSourceLabel();
})();
