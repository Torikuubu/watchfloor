# 0007. Background jobs, team response targets and Teams/Slack delivery

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (chose: team-wide targets edited by admins; real
  Teams/Slack delivery that stays off until a webhook is configured; a clean-up job
  that deletes nothing until retention periods are agreed)

## Context

Phase 5 adds work that happens without anyone pressing a button: noticing that an
incident has passed its response target, telling Teams or Slack, reminding a shift to
sign its handover, building nightly statistics and removing old data. Until now
response targets were a personal preference in each browser, so the server could not
know when an incident was late, and Teams/Slack messages were only simulated.

## Decision

**Jobs run on pg-boss inside the API process** (the queue ADR-0001 chose; pinned to
12.38.2). It keeps jobs in PostgreSQL (schema `pgboss`), so they survive restarts and
run once even with several API instances. Each job's work is a plain function that the
tests call directly; pg-boss only decides when it runs. The worker can move to its own
process later without changing the jobs.

**Response targets are team-wide** and live in the `TeamSetting` table: time to
acknowledge and time to resolve, per severity, in minutes. Everyone signed in can read
them (`GET /api/v1/settings`, and the workspace carries them); people with
`settings.sla` change them (`POST /api/v1/settings/targets`, same origin, audited with the
values before and after). In API mode the web app uses the team's targets everywhere and
the Preferences tab edits them on the server; in the browser build they stay personal.

**The deadline check runs every minute.** An open incident that passes its time to
acknowledge (no owner yet) or its time to resolve gets, once:
- a row in `IncidentAlarm` (unique per incident and kind, so it fires only once even
  if two API instances check at the same moment),
- a timeline entry by "Watchfloor" saying which target it missed,
- an audit event, a live update, and a Teams/Slack message (event `breach`).
A deadline missed more than an hour before the check first sees it (for example while
the API was stopped, or in freshly loaded sample data) is recorded without a timeline
entry or a message, so a restart does not flood the channels.

**Teams/Slack delivery is real, and off by default.**
- Channels are set in the server's environment (`CHAT_WEBHOOKS`): a name, the provider,
  the webhook address and the events it wants. Webhook addresses are secrets: they are
  never sent to the browser, logged or written to the audit log. With no channels set,
  nothing is sent and the Preferences tab says so.
- Addresses must use https on the providers' own hosts (`hooks.slack.com`;
  `*.webhook.office.com`, `*.logic.azure.com` and `*.powerplatform.com` for Teams), so a
  mistyped setting cannot make the server call an internal address.
- Events: a new critical or high incident (created or promoted), a help request, a
  missed target, a signed handover, and a test message sent by someone with
  `settings.integrations`. Each message is a row in `ChatDelivery` and a pg-boss job,
  retried with back-off when the provider fails; the row records sent or failed and the
  HTTP status, never the address. The Preferences tab shows the channels (without
  addresses) and the delivery log.
- In API mode the browser no longer simulates deliveries; the browser build still does.

### Part 2 (added 2026-12-02, same decision-maker)

**Shift times are team-wide**: a change time and an IANA time zone (`TeamSetting` key
`shifts`, default 14:00 UTC), changed by people with `settings.sla`
(`POST /api/v1/settings/shifts`, audited). The server works in the team's zone whatever
zone it runs in; the web app shows the team's change time on the viewer's own clock.

**Handover reminder**, checked every 5 minutes: in the last 30 minutes of a shift, if no
handover was signed since the shift started, the channels that take `reminder` messages
are told once (`ShiftReminder`, one row per shift, so several instances remind once).

**Nightly statistics**, run every hour: each of the last 14 finished days in the team's
zone gets one `DailyStat` row the first time the job sees it (incidents opened and closed,
median time to pick up and to resolve, targets missed, handovers signed). A finished day's
figures do not change, so they are computed once and survive later clean-up.
`GET /api/v1/stats/daily` (`analytics.view`); Analytics shows them in API mode.

**Clean-up**, once a day: per category (ended sessions, closed incidents with everything
attached, alerts never promoted, signed handovers, the Teams/Slack delivery log) a period
in days can be set in the environment (`RETENTION_*_DAYS`). **With no period nothing is
deleted**, which is how it ships. Each run is recorded (`RetentionRun`); deletions are
audited with counts. `GET /api/v1/retention` (`admin.users`) shows, per category, the
period and how much data is older than 30, 90 and 365 days, so the periods can be agreed
with the data protection officer. **The audit log is never deleted.**

## Consequences

- One new dependency (pg-boss and its own small dependencies) and one extra schema in
  the database.
- Sending to a real channel only needs an environment variable; turning it off is
  removing it.
- Sample incidents that were already late when the check first ran are recorded quietly.
