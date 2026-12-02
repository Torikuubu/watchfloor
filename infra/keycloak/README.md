# Local Keycloak (development only)

`watchfloor-realm.json` is imported by the `keycloak` service in `compose.yaml`.
It holds synthetic users only. Every password is `dev-only-password`, and the
client secret is `dev-only-client-secret`. Never use this realm outside a
local container. Keycloak reads every `.json` file in this folder, so keep
notes in this README rather than in the realm file.

| Username | Intended Watchfloor role |
| --- | --- |
| `admin.dev` | Administrator (becomes one through `BOOTSTRAP_ADMIN_USERNAME`) |
| `manager.dev`, `analyst.dev`, `viewer.dev` | assigned by an administrator |
| `newcomer.dev` | none: shows the "no role yet" state |
| `disabled.dev` | disabled in Keycloak: cannot sign in |
