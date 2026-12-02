/* API-mode loader, inlined by scripts/build.mjs after `const start = WF_BOOT => {...}`.
   1. Who am I? (/api/v1/me) Not signed in: go to sign-in, unless the person just
      signed out or a sign-in just failed (no redirect loop).
   2. No role yet: say so, and offer to sign out. Nothing else is loaded.
   3. Otherwise load /api/v1/workspace and start the app with it.
   If the API cannot be reached, the app starts on its own sample data and says so.
   Text from the URL or the API is only ever set with textContent. */
(function(){
  var params = new URLSearchParams(location.search);
  var REASONS = {expired:'the sign-in took too long or was already used', mismatch:'the sign-in response did not match the request',
    provider:'the identity provider did not confirm who you are', disabled:'your Watchfloor account is disabled'};
  function getJson(url){
    return fetch(url, {headers:{accept:'application/json'}, credentials:'same-origin', cache:'no-store'})
      .then(function(r){ return r.ok ? r.json() : Promise.reject(Object.assign(new Error('HTTP ' + r.status), {status:r.status})); });
  }
  // Ends the Watchfloor session, then follows the server to the identity provider's sign-out,
  // which comes back to /?signedout=1. Anything unexpected goes straight to that page.
  function signOut(){
    fetch('/auth/logout', {method:'POST', credentials:'same-origin'}).then(function(r){ return r.ok ? r.json() : null; }).catch(function(){ return null; }).then(function(j){ location.replace(j && /^https?:\/\//.test(j.redirect) ? j.redirect : '/?signedout=1'); });
  }
  // A small page of its own: shown instead of the app when there is nothing it may show
  function gate(title, text, action){
    var box = document.createElement('main'), h = document.createElement('h1'), p = document.createElement('p'), b = document.createElement('button');
    box.className = 'wf-gate'; h.textContent = title; p.textContent = text; b.type = 'button'; b.className = 'btn primary';
    b.textContent = action === 'signout' ? 'Sign out' : 'Sign in';
    b.addEventListener('click', action === 'signout' ? signOut : function(){ location.replace('/auth/login?returnTo=%2F'); });
    box.append(h, p, b);
    document.body.replaceChildren(box);
    document.title = title + ' · Watchfloor';
  }
  getJson('/api/v1/me').then(function(me){
    if (!me.role) return gate('No role yet', 'You are signed in as ' + me.username + ', but an administrator has not given you a Watchfloor role yet. Ask an administrator, then sign in again.', 'signout');
    return getJson('/api/v1/workspace').then(function(ws){ start({mode:'api', me:me, workspace:ws}); });
  }).catch(function(err){
    if (err && err.status === 401){
      var why = params.get('signin'), out = params.has('signedout');
      if (!why && !out){ location.replace('/auth/login?returnTo=' + encodeURIComponent('/' + location.hash)); return; }
      if (out) return gate('Signed out', 'You have signed out of Watchfloor.', 'signin');
      return gate('Sign-in did not complete', 'Watchfloor could not sign you in: ' + (REASONS[why] || 'an unknown problem') + '. Try again.', 'signin');
    }
    if (err && err.status === 403) return gate('No access', 'Your role does not include viewing incidents. Ask an administrator.', 'signout');
    console.error('Watchfloor: the API could not be reached', err);
    start({mode:'api', error:String(err && err.message || err)});
  });
})();
