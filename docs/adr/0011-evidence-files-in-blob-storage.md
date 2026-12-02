# 0011. Evidence files in Azure Blob Storage

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (chose Azure Blob Storage and a 25 MB limit per file)

## Context

Evidence on an incident was a record only (name, kind, where the original is kept, a hash
typed in by hand). Nobody could attach the actual log export, screenshot or email, and the
list was not a chain-of-custody record. The plan (decision 6) called for object storage.

## Decision

**Files go to Azure Blob Storage; the database keeps the record.**
- `POST /api/v1/incidents/:id/evidence/:evidenceId/file` (`incidents.update`, same origin) takes
  the raw bytes (`application/octet-stream`, the file name in `X-File-Name`), up to **25 MB**
  (`EVIDENCE_MAX_BYTES`). The incident must be open and the evidence record must not have a
  file yet: **a file is attached once and never replaced**; a new version is a new record.
- The bytes are stored under a name the server makes (`<incident>/<evidence>/<random>`), never
  the uploaded file name, written only if the name is new, and the record (`EvidenceFile`: file
  name, size, SHA-256, who attached it and when) is written after the bytes, in one transaction
  with a timeline entry and the incident's version. The audit event holds the size and SHA-256,
  not the file name.
- `GET` on the same address (`incidents.view`) always answers as a download:
  `application/octet-stream`, `Content-Disposition: attachment`, `nosniff`, a sandboxing CSP and
  the SHA-256 in `X-Evidence-SHA256`. Evidence can be malware, so it is never shown in the page,
  and the page says to open it only in an isolated analysis environment. Every download is audited.
- In Azure the app signs in to the storage account with its managed identity (role: Storage Blob
  Data Contributor on that account only); the account allows no shared keys and no public access,
  keeps deleted blobs and containers 30 days and versions blobs. Locally the Azurite emulator
  runs in `compose.yaml` and the API connects with `UseDevelopmentStorage=true`. With no storage
  configured, attaching is switched off and the page offers nothing to attach.
- The clean-up job (ADR-0007) removes the stored files of closed incidents it deletes.
- Two Azure SDK packages are added to the API: `@azure/storage-blob` 12.34.0 and
  `@azure/identity` 4.14.1.

## Consequences

- Evidence becomes a chain-of-custody record: what was attached, its hash, by whom and when, and
  every download.
- Disk and memory images (gigabytes) stay outside Watchfloor; their records say where they are.
- No malware scanning happens on upload. Microsoft Defender for Storage can scan the account if
  the organisation wants it; it is a separate decision with its own cost.
