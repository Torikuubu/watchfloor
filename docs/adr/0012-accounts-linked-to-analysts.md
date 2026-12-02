# 0012. Accounts linked to analysts

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (asked for accounts to be linked to analysts)

## Context

Since ADR-0010 the roster (analysts, desks, presence) lives on the server, but a signed-in
account was nobody on it. So in API mode only `floor.manage` could change presence, the
profile menu's "My status", "My incidents" and "Find my desk" did nothing, and an analyst could
not mark themselves away. Accounts come from the identity provider (ADR-0002) and analysts from
the roster; nothing tied the two together.

## Decision

**An administrator links an account to an analyst; the link is on the account.**
- `User.analystId` (nullable, unique): an account belongs to at most one analyst and an analyst
  to at most one account. Deleting an analyst row clears the link (`ON DELETE SET NULL`).
- `POST /api/v1/users/:id` with `{type: 'setAnalyst', analyst: '<id>' | null}` (`admin.users`,
  same origin) links or unlinks. The analyst must be on the roster (active); one already linked
  to another account is refused with that account's name, and the advisory lock plus the unique
  index stop two administrators linking one analyst at once. Administrators may link their own
  account (unlike their own role or switching themselves off: the link grants nothing beyond
  one's own presence). Audited as `user.analyst` with from and to.
- The signed-in person carries the link: `GET /api/v1/me` and `UserRecord` gain
  `analyst: {id, name} | null`. A link to an analyst who has left the roster counts as none.
- `POST /api/v1/people/:id` accepts `floor.manage` **or** the analyst linked to the signed-in
  account acting on themselves, for **presence only**; changing a desk still needs
  `floor.manage`. The server checks this on every request; the page's matching check only hides
  buttons.
- Linking is manual. Nothing is matched by name or e-mail, because a wrong automatic match would
  let someone change another person's presence.

This replaces the last sentence of ADR-0010's roster decision ("only `floor.manage` changes
presence" in API mode); the rest of ADR-0010 stands.

## Consequences

- Analysts mark themselves away and back from the profile menu in API mode; "My incidents" and
  "Find my desk" work for linked accounts.
- An administrator has one more thing to do for each new analyst (Users & roles, Analyst column).
- Ownership of incidents is still by analyst (the roster), not by account; this link is what a
  later change could use to show "assigned to me" from the server.

## Alternatives considered

- **Match accounts to analysts by name or e-mail at sign-in.** No set-up, but names repeat and
  differ between the identity provider and the roster; a wrong match hands someone another
  person's presence. Rejected.
- **The link on the analyst (`Analyst.userId`).** Equivalent in the database; on the account it
  sits beside the role, where administrators already manage access, and comes with the principal
  in one query.
- **Let analysts link themselves.** Anyone could claim to be anyone on the roster. Rejected.
