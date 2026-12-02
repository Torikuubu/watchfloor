/* A stand-in for the real sign-in, for route tests. The session cookie value names
   a role ("admin", "viewer", ...), "norole" is signed in without a role, and anything
   else is no session. The provider round trip is tested against Keycloak in
   auth.integration.test.ts. */
import {DEFAULT_ROLES, type Permission} from '@watchfloor/contracts';
import type {Auth, Principal} from '../src/auth.ts';

export function principalFor(roleId: string): Principal | null {
  if (roleId === 'norole') return {userId: 'u-norole', username: 'newcomer', name: 'New Comer', role: null, permissions: new Set()};
  const r = DEFAULT_ROLES.find(x => x.id === roleId);
  return r ? {userId: `u-${r.id}`, username: r.id, name: r.name, role: {id: r.id, name: r.name}, permissions: new Set<Permission>(r.permissions)} : null;
}

export function fakeAuth(over: Partial<Auth> = {}): Auth & {signedOut: string[]} {
  const signedOut: string[] = [];
  return {
    signedOut,
    beginSignIn: async returnTo => ({url: `https://idp.test/authorize?state=s1&return=${encodeURIComponent(returnTo)}`, stateKey: 'state-key'}),
    completeSignIn: async (query, stateKey) => {
      if (stateKey !== 'state-key') return {ok: false, reason: 'expired'};
      if (!new URLSearchParams(query).get('code')) return {ok: false, reason: 'provider'};
      return {ok: true, sessionId: 'admin', returnTo: '/#incidents', principal: principalFor('admin')!};
    },
    principal: async id => (id ? principalFor(id) : null),
    signOut: async id => { if (id) signedOut.push(id); },
    providerSignOutUrl: back => `https://idp.test/logout?post_logout_redirect_uri=${encodeURIComponent(back)}`,
    ...over,
  };
}
