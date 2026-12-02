/* Turns the API's workspace (packages/contracts, Workspace) into the app's world
   snapshot shape, so the existing validators in 05c-world-store.js check API data
   exactly as they check data read back from browser storage.
   Pure: the caller passes the lookups that need app state. */

const ms = v => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };

/**
 * @param {object} ws  the Workspace response
 * @param {object} o
 * @param {number} o.schemaVersion             the app's snapshot version
 * @param {(name: string|null) => string|null} o.analystId   display name -> analyst ID
 * @param {(type: string) => number} o.typeIndex             incident type name -> template index
 */
// One run from the API (AutomationRun) in the app's shape. `mine`: the signed-in person asked for it.
export function runFromServer(r){
  return {id:r.id, inc:r.incident, act:r.action, kind:r.kind, text:r.text, state:r.state, requestedBy:r.requestedBy, requestedAt:ms(r.requestedAt),
    approvedBy:r.approvedBy || undefined, finishedAt:ms(r.finishedAt) || undefined, log:(r.log || []).map(l => ({t:ms(l.t), text:l.text})), mine:r.requestedByMe === true};
}

// One signed handover from the API (Handover) in the app's shape. statusLabel turns "in_progress" into "In progress".
export function handoverFromServer(h, statusLabel = s => s){
  return {id:h.id, t:ms(h.t), by:h.by, shift:h.shift, window:h.window, to:h.to, counts:{...h.counts},
    incidents:(h.incidents || []).map(x => ({id:x.id, title:x.title, priority:x.priority, owner:x.owner || 'Unassigned', status:statusLabel(x.status), note:x.note})),
    observations:h.observations, pending:h.pending, nextSteps:h.nextSteps};
}

export function worldFromWorkspace(ws, {schemaVersion, analystId, typeIndex, rosterId = () => null}){
  const incidents = (ws.incidents || []).map(i => ({
    id:i.id, version:i.version, tpl:typeIndex(i.incidentType), title:i.title, severity:i.severity, status:i.status, priority:i.priority,
    assignee:analystId(i.assignee), owner:rosterId(i.assignee) || undefined, created:ms(i.created), updated:ms(i.updated), resolvedAt:ms(i.resolvedAt),
    host:i.host, ip:i.ip, rule:i.rule, level:i.level, groups:i.ruleGroups, tactic:i.tactic, tech:i.technique, techName:i.techniqueName,
    desc:i.description, story:i.story, help:i.help, alertCount:i.alertCount, users:i.users, systems:i.systems,
    ackAt:ms(i.ackAt), respondAt:ms(i.respondAt), escalatedAt:ms(i.escalatedAt), escalatedBy:analystId(i.escalatedBy), escalation:analystId(i.escalation),
    closure:i.closure ? {reason:i.closure.reason, lessons:i.closure.lessons, by:i.closure.by, t:ms(i.closure.t)} : null,
    done:i.completedSteps,
    notes:i.notes.map(n => ({t:ms(n.t), text:n.text, by:n.by})),
    timeline:i.timeline.map(e => ({t:ms(e.t), text:e.text, by:e.by, c:'var(--accent)'})),
    iocs:i.indicators.map(x => ({type:x.type, value:x.value, verdict:x.verdict, note:x.note, firstSeen:ms(x.firstSeen) || undefined})),
    actions:i.actions.map(a => ({id:a.id, kind:a.kind, text:a.text, state:a.state, by:a.by, t:ms(a.changedAt) || undefined})),
    evidence:i.evidence.map(e => ({id:e.id, name:e.name, kind:e.kind, detail:e.detail, desc:e.description, by:e.by, t:ms(e.t),
      collectedAt:ms(e.collectedAt) || undefined, source:e.source, entity:e.entity || undefined, hash:e.hash || undefined,
      file:e.file ? {name:e.file.name, size:e.file.size, sha256:e.file.sha256, by:e.file.uploadedBy, t:ms(e.file.uploadedAt)} : undefined})),
    links:i.links.map(l => ({inc:l.incident, status:l.status, reason:l.reason, by:l.by, t:ms(l.t)})),
    chain:i.correlatedAlerts.map(c => ({id:c.alert, t:ms(c.t), rule:c.rule, level:c.level, desc:c.description, n:c.count, why:c.reason, agent:c.agent, ip:c.ip})),
  }));
  const alerts = (ws.alerts || []).map(a => ({id:a.id, t:ms(a.t), level:a.level, rule:a.rule, desc:a.description, tactic:a.tactic, agent:a.agent, ip:a.ip,
    promoted:a.incident || false}));
  return {v:schemaVersion, savedAt:ms(ws.generatedAt), incSeq:1, alertSeq:1, runSeq:1000, incidents, alerts, runs:(ws.runs || []).map(runFromServer),
    // The server's state for the agents and the floor crew (ADR-0010), in the snapshot's shape
    agents:(ws.agents || []).map(a => ({id:a.id, status:a.status, lastKA:ms(a.lastKeepAlive), lastEvent:ms(a.lastEvent), eps:a.eps})),
    seats:(ws.people || []).filter(p => p.onFloor).map(p => ({id:p.id, desk:p.desk, presence:p.presence}))};
}
