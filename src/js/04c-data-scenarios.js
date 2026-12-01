
/* =========================================================
   Scenario stories (simulated)
   ---------------------------------------------------------
   Every incident gets a coherent story: what happened, the chain of
   correlated alerts that produced it, affected users and systems,
   indicators of compromise, evidence, and response actions.
   Domains use the reserved .example TLD and IPs come from the
   documentation ranges, so nothing here points at a real system.
   ========================================================= */
const PEOPLE = {
  'a.osei':{name:'Akosua Osei', dept:'Finance', role:'Accounts payable lead'},
  'b.asare':{name:'Benjamin Asare', dept:'Finance', role:'Financial analyst'},
  'k.amoah':{name:'Kezia Amoah', dept:'HR', role:'HR business partner'},
  'j.tetteh':{name:'Joel Tetteh', dept:'Engineering', role:'Backend engineer'},
  'm.addo':{name:'Mercy Addo', dept:'Operations', role:'Operations coordinator'},
  'svc-deploy':{name:'svc-deploy', dept:'IT', role:'Deployment service account', service:true},
  'svc-backup':{name:'svc-backup', dept:'IT', role:'Backup service account', service:true},
  'svc-sql':{name:'svc-sql', dept:'IT', role:'SQL Server service account', service:true},
  'www-data':{name:'www-data', dept:'IT', role:'Web server account', service:true},
};
const HOST_USER = {'wks-fin-12':'a.osei', 'wks-fin-03':'b.asare', 'wks-hr-04':'k.amoah', 'wks-eng-21':'j.tetteh', 'wks-ops-09':'m.addo'};
const ASSET_TIER = host => /^(dc-|fs-|db-)/.test(host) ? 'Tier 1 · business critical' : /^(srv-|mail-|vpn-|k8s-)/.test(host) ? 'Tier 2 · production' : 'Tier 3 · workstation';
const ASSET_LABEL = host => /^dc-/.test(host) ? 'Domain controller' : /^fs-/.test(host) ? 'File server' : /^db-/.test(host) ? 'Database server' : /^srv-web/.test(host) ? 'Public web server' : /^srv-app/.test(host) ? 'Application server' : /^mail-/.test(host) ? 'Mail gateway' : /^vpn-/.test(host) ? 'VPN gateway' : /^k8s-/.test(host) ? 'Kubernetes node' : 'Workstation';
// Priority combines severity with how critical the affected asset is.
//                tier 1  tier 2  tier 3
const PRIORITY_MATRIX = {
  critical:      ['P1',   'P1',   'P1'],
  high:          ['P1',   'P2',   'P2'],
  medium:        ['P2',   'P3',   'P3'],
  low:           ['P3',   'P4',   'P4'],
};
const assetTierNum = host => /^(dc-|fs-|db-)/.test(host) ? 1 : /^(srv-|mail-|vpn-|k8s-)/.test(host) ? 2 : 3;
const priorityOf = (sev, host) => PRIORITY_MATRIX[sev][assetTierNum(host) - 1];
const PRIORITY_LABEL = {P1:'P1 · act now', P2:'P2 · urgent', P3:'P3 · normal', P4:'P4 · low'};
const CLOSE_REASONS = {
  tp_contained:'True positive: contained and remediated',
  tp_noimpact:'True positive: no impact found',
  fp_tuning:'False positive: rule needs tuning',
  benign:'Benign: expected or authorised activity',
  duplicate:'Duplicate of another incident',
};

// Deterministic per-incident random numbers and fake hashes
function seededRand(str){ let s = 2166136261; for (const ch of str) s = Math.imul(s ^ ch.charCodeAt(0), 16777619) >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
const fakeHash = (r, n = 64) => Array.from({length:n}, () => '0123456789abcdef'[Math.floor(r() * 16)]).join('');

/* Story kits, one per incident template (same order as TPL).
   chain: alerts that led here, oldest first. m = minutes before the incident opened.
   n = how many identical alerts the row stands for. why = the correlation reason. */
const KITS = [
  /* 0 SSH brute force followed by successful login */ (x, r) => ({
    story:`${x.ip} tried ${40 + Math.floor(r() * 30)} passwords against SSH on ${x.host} in under ten minutes, then logged in as svc-deploy. Six minutes later the same session ran sudo to become root. Watchfloor grouped the failures, the success and the privilege use into one investigation and raised it to high severity.`,
    users:['svc-deploy'],
    chain:[
      {m:16, rule:5716, level:5, desc:'sshd: authentication failed', n:44, why:'Same source IP, same target host'},
      {m:7, rule:5710, level:5, desc:'sshd: attempt to log in with a non-existent user', n:9, why:'Same source IP'},
      {m:6, rule:5715, level:3, desc:'sshd: authentication success (svc-deploy)', why:'Success from the IP that was brute-forcing'},
      {m:0, rule:5402, level:8, desc:'Successful sudo to ROOT executed (svc-deploy)', why:'Privilege use in the same session within 10 minutes'},
    ],
    iocs:[{type:'IP address', value:x.ip, verdict:'Malicious', note:'Source of the password attempts'}, {type:'Account', value:'svc-deploy', verdict:'Compromised', note:'Logged in from an external address'}, {type:'File', value:'/tmp/.cache/kworkerd', verdict:'Suspicious', note:'Binary dropped after root access'}],
    evidence:[{name:'auth.log export, 02:00–now', kind:'Log export'}, {name:'sudo session transcript', kind:'Log export'}, {name:'kworkerd binary', kind:'File sample', detail:'SHA-256 ' + fakeHash(r)}],
    actions:[['Containment', `Block ${x.ip} at the perimeter firewall`], ['Containment', 'Disable svc-deploy and revoke its SSH keys'], ['Remediation', 'Remove the dropped binary and check crontab and systemd units'], ['Remediation', 'Allow key-only SSH logins; turn off password authentication']],
  }),
  /* 1 Encoded PowerShell command executed */ (x, r) => ({
    story:`${PEOPLE[HOST_USER[x.host]] ? PEOPLE[HOST_USER[x.host]].name : 'A user'} opened an invoice attachment. Word started PowerShell with an encoded command, which downloaded a second stage from docs-cdn-sync.example. The parent-child process pair and the new outbound connection were correlated into this incident.`,
    users:[HOST_USER[x.host] || 'k.amoah'],
    chain:[
      {m:4, rule:100620, level:6, desc:'Mail gateway: attachment Invoice_8841.docm delivered', why:'Same user, minutes before execution'},
      {m:1, rule:92057, level:10, desc:'Sysmon: WINWORD.EXE spawned powershell.exe -EncodedCommand', why:'Office application starting a script interpreter'},
      {m:0, rule:92101, level:9, desc:'Sysmon: powershell.exe connected to docs-cdn-sync.example', why:'Network connection by the same process'},
    ],
    iocs:[{type:'Domain', value:'docs-cdn-sync.example', verdict:'Malicious', note:'Second-stage download'}, {type:'SHA-256', value:fakeHash(r), verdict:'Malicious', note:'Invoice_8841.docm'}, {type:'Command line', value:'powershell -nop -w hidden -enc SQBFAFgAIAAo…', verdict:'Malicious', note:'Truncated'}],
    evidence:[{name:'Process tree export', kind:'Endpoint telemetry'}, {name:'PowerShell script block log (event 4104)', kind:'Log export'}, {name:'Original email with attachment', kind:'Email'}],
    actions:[['Containment', `Isolate ${x.host}`], ['Containment', 'Block docs-cdn-sync.example at the proxy and DNS'], ['Remediation', 'Reset the user password and sign out all sessions'], ['Remediation', 'Turn on the Office "block child processes" rule']],
  }),
  /* 2 Possible ransomware: mass file changes on share */ (x, r) => ({
    story:`Microsoft Defender was switched off on wks-ops-09, shadow copies were deleted, and within three minutes more than 900 files on the ${x.host} finance share were renamed to *.lockd. A ransom note appeared in each folder. All signals trace back to Mercy Addo's session on wks-ops-09.`,
    users:['m.addo'], extraSystems:['wks-ops-09'],
    chain:[
      {m:22, rule:62152, level:12, desc:'Defender real-time protection disabled on wks-ops-09', why:'Same user session as the file changes'},
      {m:9, rule:100212, level:13, desc:'vssadmin.exe delete shadows /all /quiet on wks-ops-09', why:'Classic ransomware preparation step'},
      {m:2, rule:550, level:7, desc:'Integrity checksum changed (×900+) on \\\\fs-01\\finance', n:912, why:'Changes made over SMB from wks-ops-09'},
      {m:0, rule:100210, level:15, desc:'Mass file rename with new extension .lockd', why:'Volume threshold crossed'},
    ],
    iocs:[{type:'File extension', value:'.lockd', verdict:'Malicious'}, {type:'File name', value:'RESTORE-FILES.txt', verdict:'Malicious', note:'Ransom note'}, {type:'SHA-256', value:fakeHash(r), verdict:'Malicious', note:'Encryptor found in %TEMP% on wks-ops-09'}, {type:'IP address', value:'10.20.7.9', verdict:'Compromised host', note:'wks-ops-09, SMB client'}],
    evidence:[{name:'File integrity change list (912 files)', kind:'Log export'}, {name:'Ransom note copy', kind:'File sample'}, {name:'Memory image of wks-ops-09', kind:'Memory image'}],
    actions:[['Containment', 'Isolate wks-ops-09 from the network'], ['Containment', 'Set the finance share to read-only'], ['Containment', 'Disable Mercy Addo\'s account pending review'], ['Remediation', 'Restore the finance share from the 02:00 backup'], ['Remediation', 'Reimage wks-ops-09']],
  }),
  /* 3 New local administrator account created */ (x, r) => ({
    story:`An account called helpdesk_tmp was created on ${x.host} and added to the local Administrators group at ${fmtClock(x.created)}. There is no matching change ticket, and the account logged on interactively two minutes later.`,
    users:[HOST_USER[x.host] || 'k.amoah'],
    chain:[{m:3, rule:60109, level:8, desc:'User account created: helpdesk_tmp', why:'Same host'}, {m:2, rule:60154, level:12, desc:'helpdesk_tmp added to Administrators', why:'Privilege grant to the new account'}, {m:0, rule:60106, level:3, desc:'Interactive logon by helpdesk_tmp', why:'New admin account used right away'}],
    iocs:[{type:'Account', value:'helpdesk_tmp', verdict:'Suspicious', note:'Created outside a change window'}],
    evidence:[{name:'Security event log 4720, 4732, 4624', kind:'Log export'}],
    actions:[['Containment', 'Disable helpdesk_tmp'], ['Remediation', 'Find who created it and from which session'], ['Remediation', 'Review local admin membership on similar hosts']],
  }),
  /* 4 Outbound connection to known malicious IP */ (x, r) => ({
    story:`${x.host} has been connecting to 198.51.100.77 every 60 seconds since ${fmtClock(x.created - 40 * MIN)}. The address is on the sample threat feed as command-and-control for a commodity botnet. The regular interval looks like beaconing.`,
    users:[],
    chain:[{m:40, rule:100320, level:12, desc:'Firewall: allowed connection to listed C2 address 198.51.100.77', n:41, why:'Same destination every 60 seconds'}, {m:39, rule:100318, level:6, desc:'DNS lookup: telemetry-update.example → 198.51.100.77', why:'Name that resolves to the C2 address'}],
    iocs:[{type:'IP address', value:'198.51.100.77', verdict:'Malicious', note:'Sample feed: botnet C2'}, {type:'Domain', value:'telemetry-update.example', verdict:'Malicious'}],
    evidence:[{name:'Firewall flow log extract', kind:'Log export'}, {name:'Packet capture, 5 minutes', kind:'PCAP'}],
    actions:[['Containment', 'Block 198.51.100.77 and telemetry-update.example'], ['Containment', `Isolate ${x.host} if the beacon is confirmed`], ['Remediation', 'Find and remove the process making the connections']],
  }),
  /* 5 Web shell indicators on web server */ (x, r) => ({
    story:`${x.ip} scanned ${x.host} for upload forms, uploaded img_4471.php to /uploads/, and has since sent it POST requests with a cmd= parameter. The server ran id and whoami as www-data.`,
    users:['www-data'],
    chain:[{m:35, rule:31151, level:6, desc:'Multiple 400 errors from the same source (directory scan)', n:180, why:'Same source IP'}, {m:12, rule:31533, level:9, desc:'POST to /upload.php with a .php file', why:'Same source IP, upload after the scan'}, {m:11, rule:550, level:7, desc:'New file /var/www/uploads/img_4471.php', why:'File created by the upload'}, {m:0, rule:31516, level:14, desc:'POST /uploads/img_4471.php?cmd=whoami', why:'Commands sent to the uploaded file'}],
    iocs:[{type:'IP address', value:x.ip, verdict:'Malicious'}, {type:'URL path', value:'/uploads/img_4471.php', verdict:'Malicious', note:'Web shell'}, {type:'SHA-256', value:fakeHash(r), verdict:'Malicious', note:'img_4471.php'}],
    evidence:[{name:'Web access log extract', kind:'Log export'}, {name:'img_4471.php', kind:'File sample'}],
    actions:[['Containment', `Block ${x.ip} at the web application firewall`], ['Containment', 'Take the upload form offline'], ['Remediation', 'Remove the web shell and search for other new files'], ['Remediation', 'Patch the upload validation flaw']],
  }),
  /* 6 /etc/passwd modified outside change window */ (x, r) => ({
    story:`/etc/passwd on ${x.host} changed at ${fmtClock(x.created)} and now contains a new user, sysupd, with UID 0. No change ticket covers it.`,
    users:[],
    chain:[{m:1, rule:5902, level:8, desc:'New user added to the system: sysupd', why:'Same host, one minute apart'}, {m:0, rule:550, level:9, desc:'Integrity checksum changed: /etc/passwd', why:'File change matching the new user'}],
    iocs:[{type:'Account', value:'sysupd (UID 0)', verdict:'Suspicious', note:'A second root-equivalent account'}],
    evidence:[{name:'/etc/passwd before and after', kind:'File sample'}, {name:'auditd records', kind:'Log export'}],
    actions:[['Containment', 'Lock the sysupd account'], ['Remediation', 'Find the process and session that wrote the file']],
  }),
  /* 7 RDP brute force from external address */ (x, r) => ({
    story:`${x.ip} attempted RDP logons against ${x.host} ${120 + Math.floor(r() * 80)} times using common usernames. No attempt succeeded. Severity stays low unless a success follows.`,
    users:[],
    chain:[{m:25, rule:60122, level:5, desc:'Windows logon failure (RDP)', n:150, why:'Same source IP'}, {m:0, rule:60204, level:10, desc:'Multiple Windows logon failures', why:'Threshold crossed'}],
    iocs:[{type:'IP address', value:x.ip, verdict:'Suspicious', note:'Password spraying'}],
    evidence:[{name:'Security log 4625 extract', kind:'Log export'}],
    actions:[['Containment', `Block ${x.ip}`], ['Remediation', 'Check that RDP is not exposed to the internet']],
  }),
  /* 8 Malware detected by VirusTotal integration */ (x, r) => ({
    story:`${PEOPLE[HOST_USER[x.host]] ? PEOPLE[HOST_USER[x.host]].name : 'A user'} downloaded PO_23771.pdf.exe from a link in a shipping notification. VirusTotal (simulated lookup) flags the file with 38 of 70 engines. It was executed once before Defender quarantined it.`,
    users:[HOST_USER[x.host] || 'a.osei'],
    chain:[{m:5, rule:100640, level:5, desc:'Proxy: download of PO_23771.pdf.exe from shipping-notice.example', why:'Same user and host'}, {m:4, rule:554, level:5, desc:'New file in Downloads: PO_23771.pdf.exe', why:'File from that download'}, {m:0, rule:87105, level:12, desc:'VirusTotal: 38/70 engines detect the file', why:'Hash lookup of the new file'}],
    iocs:[{type:'SHA-256', value:fakeHash(r), verdict:'Malicious', note:'PO_23771.pdf.exe'}, {type:'Domain', value:'shipping-notice.example', verdict:'Malicious'}, {type:'File path', value:'C:\\Users\\…\\Downloads\\PO_23771.pdf.exe', verdict:'Malicious'}],
    evidence:[{name:'Quarantined sample', kind:'File sample'}, {name:'Proxy log entry', kind:'Log export'}],
    actions:[['Containment', `Isolate ${x.host}`], ['Containment', 'Block shipping-notice.example'], ['Remediation', 'Full scan and check for persistence'], ['Remediation', 'Search all agents for the same hash']],
  }),
  /* 9 Impossible travel sign-in */ (x, r) => ({
    story:`${PEOPLE[HOST_USER[x.host]] ? PEOPLE[HOST_USER[x.host]].name : 'A user'} signed in to Microsoft 365 from Accra at ${fmtClock(x.created - 20 * MIN)} and again from ${x.ip} (registered abroad) 20 minutes later. The second sign-in approved an MFA prompt that the user says they did not expect.`,
    users:[HOST_USER[x.host] || 'b.asare'],
    chain:[{m:20, rule:91540, level:3, desc:'Microsoft 365 sign-in from Accra (usual location)', why:'Same account'}, {m:0, rule:91545, level:10, desc:`Microsoft 365 sign-in from ${x.ip}, 5,000 km away`, why:'Distance too far for the time between sign-ins'}],
    iocs:[{type:'IP address', value:x.ip, verdict:'Suspicious'}, {type:'Account', value:HOST_USER[x.host] || 'b.asare', verdict:'At risk'}],
    evidence:[{name:'Entra ID sign-in log extract (sample)', kind:'Log export'}],
    actions:[['Containment', 'Revoke the user\'s sessions and refresh tokens'], ['Containment', 'Reset the password'], ['Remediation', 'Check mailbox rules and forwarding']],
  }),
  /* 10 Internal host scanning the network */ (x, r) => ({
    story:`${x.host} contacted more than 300 internal hosts on ports 22, 445 and 3389 within five minutes. The process is nmap.exe, run by ${HOST_USER[x.host] || 'a local user'}. It may be unauthorised testing or a compromised host.`,
    users:[HOST_USER[x.host] || 'j.tetteh'],
    chain:[{m:6, rule:86601, level:6, desc:'Suricata: ET SCAN Nmap scripting engine', n:320, why:'Same source host'}, {m:0, rule:40601, level:10, desc:'Host contacted 300+ internal hosts', why:'Threshold crossed'}],
    iocs:[{type:'Process', value:'nmap.exe', verdict:'Suspicious'}],
    evidence:[{name:'IDS alert export', kind:'Log export'}],
    actions:[['Containment', 'Ask the user whether this was authorised testing'], ['Remediation', 'Remove the tool if it is not approved']],
  }),
  /* 11 Defender real-time protection disabled */ (x, r) => ({
    story:`Real-time protection was turned off on ${x.host} through the registry by a local user. Nothing else suspicious has been seen yet, but this often comes before malware runs.`,
    users:[HOST_USER[x.host] || 'b.asare'],
    chain:[{m:1, rule:92302, level:7, desc:'Registry: DisableRealtimeMonitoring set to 1', why:'Same host'}, {m:0, rule:62152, level:12, desc:'Defender real-time protection disabled', why:'Result of that registry change'}],
    iocs:[{type:'Registry key', value:'HKLM\\…\\Real-Time Protection\\DisableRealtimeMonitoring', verdict:'Suspicious'}],
    evidence:[{name:'Defender operational log', kind:'Log export'}],
    actions:[['Containment', 'Turn protection back on through policy'], ['Remediation', 'Remove local admin rights the user should not have']],
  }),
  /* 12 Kerberoasting */ (x, r) => ({
    story:`Joel Tetteh's account requested RC4-encrypted service tickets for 27 service accounts from ${x.host} in two minutes. Joel's workstation, wks-eng-21, was also flagged for scanning earlier. Together they look like an attacker using his account to collect crackable hashes.`,
    users:['j.tetteh', 'svc-sql', 'svc-backup'], extraSystems:['wks-eng-21'],
    chain:[{m:3, rule:60103, level:5, desc:'Kerberos service ticket requested with RC4 encryption', n:27, why:'Same requesting account'}, {m:0, rule:100450, level:13, desc:'27 service tickets in 2 minutes from one account', why:'Threshold crossed'}],
    iocs:[{type:'Account', value:'j.tetteh', verdict:'At risk'}, {type:'Host', value:'wks-eng-21', verdict:'Suspicious', note:'Also in a scanning incident'}],
    evidence:[{name:'Domain controller event 4769 extract', kind:'Log export'}],
    actions:[['Containment', 'Reset j.tetteh and sign out all sessions'], ['Remediation', 'Rotate passwords for the 27 service accounts'], ['Remediation', 'Move service accounts to AES-only Kerberos']],
  }),
  /* 13 DNS tunneling suspected */ (x, r) => ({
    story:`${x.host} has sent about one DNS TXT query every two seconds to random-looking subdomains of data-sync.example, a domain registered three days ago. This matches data being smuggled out over DNS.`,
    users:['svc-sql'],
    chain:[{m:30, rule:100510, level:11, desc:'DNS query with a high-entropy subdomain', n:900, why:'Same parent domain, steady rate'}, {m:0, rule:100511, level:11, desc:'Newly registered domain: data-sync.example', why:'Domain age under 30 days'}],
    iocs:[{type:'Domain', value:'data-sync.example', verdict:'Malicious'}],
    evidence:[{name:'DNS resolver log extract', kind:'Log export'}],
    actions:[['Containment', 'Sinkhole data-sync.example'], ['Remediation', 'Find the process making the queries on the database server']],
  }),
  /* 14 Critical CVE on internet-facing host */ (x, r) => ({
    story:`Vulnerability detection (simulated) found a critical remote-code-execution flaw (CVE-SAMPLE-0001, CVSS 9.8) in a service on ${x.host} that is reachable from the internet. No exploitation has been seen. The aim is to patch before it is.`,
    users:[],
    chain:[{m:0, rule:23506, level:14, desc:'Vulnerability detector: CVE-SAMPLE-0001 (CVSS 9.8) on an exposed service', why:'Exposed host with a critical CVE'}],
    iocs:[],
    evidence:[{name:'Vulnerability scan report', kind:'Report'}],
    actions:[['Containment', 'Restrict the service to the VPN until it is patched'], ['Remediation', 'Apply the vendor patch'], ['Remediation', 'Rescan to confirm']],
  }),
  /* 15 Suspicious scheduled task */ (x, r) => ({
    story:`A scheduled task named "OneDrive Sync Helper" was created on ${x.host}. It runs a script from %TEMP% every ten minutes. The name imitates a real product.`,
    users:[HOST_USER[x.host] || 'm.addo'],
    chain:[{m:0, rule:92154, level:8, desc:'Scheduled task created: OneDrive Sync Helper', why:'Task action points to %TEMP%'}],
    iocs:[{type:'File path', value:'%TEMP%\\odsync.ps1', verdict:'Suspicious'}],
    evidence:[{name:'Task XML export', kind:'File sample'}],
    actions:[['Containment', 'Disable the task'], ['Remediation', 'Review odsync.ps1 and remove it']],
  }),
  /* 16 Phishing link clicked */ (x, r) => ({
    story:`A message spoofing the IT service desk asked staff to "re-verify Microsoft 365". Three people received it. Kezia Amoah clicked the link, and the proxy shows a credential form at m365-verify-login.example was submitted.`,
    users:['k.amoah'],
    chain:[{m:12, rule:100610, level:5, desc:'Mail gateway: message from it-servicedesk@corp-helpdesk.example delivered', n:3, why:'Same sender and subject'}, {m:1, rule:100620, level:10, desc:'Proxy: k.amoah opened m365-verify-login.example', why:'Link from that message'}, {m:0, rule:100621, level:10, desc:'Proxy: form POST to m365-verify-login.example', why:'Credentials were probably submitted'}],
    iocs:[{type:'Domain', value:'m365-verify-login.example', verdict:'Malicious'}, {type:'Sender', value:'it-servicedesk@corp-helpdesk.example', verdict:'Malicious'}],
    evidence:[{name:'Original email (.eml)', kind:'Email'}, {name:'Proxy log extract', kind:'Log export'}],
    actions:[['Containment', 'Remove the message from all mailboxes'], ['Containment', 'Reset Kezia Amoah\'s password and revoke sessions'], ['Remediation', 'Block the domain and the sender']],
  }),
  /* 17 Unusual sudo to root */ (x, r) => ({
    story:`svc-deploy ran sudo su - on ${x.host} for the first time in 90 days, outside any deployment window.`,
    users:['svc-deploy'],
    chain:[{m:0, rule:5402, level:8, desc:'Successful sudo to ROOT executed (svc-deploy)', why:'First use in 90 days'}],
    iocs:[{type:'Account', value:'svc-deploy', verdict:'Suspicious'}],
    evidence:[{name:'sudo log', kind:'Log export'}],
    actions:[['Remediation', 'Confirm with the platform team whether this was planned']],
  }),
  /* 18 Wazuh agent stopped reporting (sample) */ (x, r) => ({
    story:`The monitoring agent on ${x.host} stopped sending keep-alives. This can be maintenance, a crash, or someone turning off monitoring before an attack.`,
    users:[], chain:[{m:0, rule:504, level:7, desc:'Agent disconnected', why:'No keep-alive received'}], iocs:[], evidence:[],
    actions:[['Containment', 'Check other logs for activity on the host'], ['Remediation', 'Restart or reinstall the agent']],
  }),
];

const CLOSURES = {
  0:['tp_contained', 'Password SSH logins should never have been enabled on the VPN gateway. Added a configuration check to the hardening baseline.'],
  5:['tp_contained', 'The upload form accepted .php files. Added server-side file-type checks, and the WAF now blocks executable uploads.'],
  1:['fp_tuning', 'A finance macro uses encoded PowerShell legitimately. Excluded that signed script by hash instead of disabling the rule.'],
  10:['benign', 'Authorised internal scan by the platform team. They will now register scans in the change calendar first.'],
  8:['tp_contained', 'Defender quarantined the file before persistence. Added the sender domain to the block list.'],
  16:['tp_noimpact', 'Credentials were reset within 20 minutes and no sign-ins followed. Phishing-resistant MFA would have stopped this.'],
};

function enrichIncident(inc){
  const r = seededRand(inc.id);
  const kit = (KITS[inc.tpl] || KITS[KITS.length - 1])(inc, r);
  inc.story = kit.story;
  inc.priority = priorityOf(inc.severity, inc.host);
  inc.users = (kit.users || []).filter(Boolean);
  inc.systems = [inc.host, ...(kit.extraSystems || [])];
  inc.iocs = (kit.iocs || []).map(o => Object.assign({firstSeen:inc.created - (5 + Math.floor(r() * 40)) * MIN}, o));
  inc.evidence = (kit.evidence || []).map((e, k) => Object.assign({id:`ev-${inc.id}-${k}`, by:'Correlation engine', t:inc.created + Math.floor(r() * 20) * MIN}, e));
  inc.chain = inc.liveChain || kit.chain.map((c, k) => ({id:alertSeq++, t:inc.created - c.m * MIN - (kit.chain.length - k) * 7000, rule:c.rule, level:c.level, desc:c.desc, n:c.n || 1, why:c.why, agent:inc.host, ip:inc.ip}));
  inc.alertCount = inc.chain.reduce((s, c) => s + c.n, 0);
  inc.alerts = inc.chain;
  const closed = inc.status === 'resolved' || inc.status === 'false_positive';
  const contained = closed || inc.status === 'contained';
  inc.actions = (kit.actions || []).map(([kind, text], k) => ({id:inc.id + '-a' + k, kind, text,
    state: closed ? 'done' : kind === 'Containment' && contained ? 'done' : kind === 'Containment' && inc.status === 'in_progress' && k === 0 ? 'in_progress' : 'planned',
    by: inc.assignee ? analystById[inc.assignee].name : null}));
  inc.escalation = inc.escalation || ((inc.help || inc.severity === 'critical') && isOpenRaw(inc) ? 'a0' : null);
  // When the escalation and the first containment happened (used by Analytics)
  if (inc.escalation && !inc.escalatedAt){ inc.escalatedAt = Math.min(T0, (inc.ackAt || inc.created) + (5 + Math.floor(r() * 40)) * MIN); inc.escalatedBy = inc.assignee || null; }
  if (contained && !inc.respondAt) inc.respondAt = Math.min(inc.resolvedAt || T0, (inc.ackAt || inc.created) + (10 + Math.floor(r() * 60)) * MIN);
  if (closed && !inc.closure){
    const c = CLOSURES[inc.tpl] || ['tp_contained', 'Handled with the standard playbook. No new lessons recorded.'];
    inc.closure = {reason:inc.status === 'false_positive' ? 'fp_tuning' : c[0], lessons:c[1], by:inc.assignee ? analystById[inc.assignee].name : 'Shift lead', t:inc.resolvedAt};
  }
  // who did what: every timeline entry carries an actor
  inc.timeline.forEach(e => { if (!e.by) e.by = /^Wazuh rule|^Incident opened/.test(e.text) ? 'Correlation engine' : /^Assigned/.test(e.text) ? 'Grace Appiah' : inc.assignee ? analystById[inc.assignee].name : 'System'; });
  if (inc.timeline[0]) inc.timeline[0].text = `First correlated alert on ${inc.host}: rule ${inc.chain[0].rule}, ${inc.chain[0].desc}`;
  return inc;
}
const isOpenRaw = i => i.status !== 'resolved' && i.status !== 'false_positive';

// Put an incident's correlated alerts into the alert stream, linked back to the incident
function linkChainAlerts(inc){
  inc.chain.forEach(c => { if (!alerts.some(a => a.id === c.id)) alerts.push({id:c.id, t:c.t, level:c.level, rule:c.rule, desc:c.desc + (c.n > 1 ? ` (×${c.n})` : ''), tactic:inc.tactic, agent:c.agent, ip:c.ip, promoted:inc.id}); });
  alerts.sort((a, b) => b.t - a.t);
}
incidents.forEach(inc => { enrichIncident(inc); linkChainAlerts(inc); });
scenariosReady = true;
