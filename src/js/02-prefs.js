/* =========================================================
   Preferences
   ========================================================= */
const DEFAULT_PREFS = {
  theme:'system', density:'comfortable', h24:true,
  live:true, liveInterval:8,
  sla:{critical:60, high:240, medium:720, low:2880},
  ack:{critical:15, high:30, medium:120, low:480},
  floorMode:'3d', labels:true, autoRotate:false, pulse:true, shadows:true,
  notifyCritical:true, notifyHelp:true, notifyAssign:false, notifyResolve:false,
  wazuhApi:'https://wazuh-manager.lab.local:55000', indexer:'https://wazuh-indexer.lab.local:9200', apiUser:'watchfloor-ro', verifyTls:true,
  shiftName:'Shift B', shiftStart:'14:00', shiftEnd:'22:00', capacity:4,
  channels:[
    {id:'c1', provider:'teams', name:'SOC – Critical alerts', on:true, events:['critical','help','breach']},
    {id:'c2', provider:'slack', name:'#soc-shift', on:true, events:['handover','breach','agent']},
    {id:'c3', provider:'slack', name:'#security-leads', on:false, events:['critical']},
  ]
};
// Saved preferences are validated key by key; anything malformed falls back to its default
const prefs = sanitizePrefs(store.get('prefs', {}), DEFAULT_PREFS);
const savePrefs = () => store.set('prefs', sanitizePrefs(prefs, DEFAULT_PREFS));

