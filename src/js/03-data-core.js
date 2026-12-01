/* =========================================================
   Sample data: floor, analysts, incidents, alerts
   ========================================================= */
// Room is 30 m x 20 m (x: -15..15, z: -10..10). Video wall on the north wall (z = -10). Analysts face north.
// The operations floor is tiered: row A on the floor, rows B and C on risers, so every row sees the video wall.
const ROOM = {x1:-15, x2:15, z1:-10, z2:10, h:3.4};
const DESKS = [];
const ROWS = {A:{z:-4.6, lift:0}, B:{z:-1.6, lift:.2}, C:{z:1.4, lift:.4}};
const COLS = [-7.6,-5.4,-3.2,3.2,5.4,7.6];
Object.keys(ROWS).forEach(r => COLS.forEach((x,i) => DESKS.push({id:r+(i+1), x, z:ROWS[r].z, lift:ROWS[r].lift, row:r, w:2.0, zone:'ops'})));
DESKS.push({id:'L1', x:0, z:5.8, lift:.5, row:'L', w:2.6, lead:true, zone:'command'});
// Threat intelligence pod (north-west corner): two desks facing their own wall screens
DESKS.push({id:'T1', x:-13.3, z:-6.4, lift:0, row:'T', w:2.0, zone:'intel'});
DESKS.push({id:'T2', x:-11.1, z:-6.4, lift:0, row:'T', w:2.0, zone:'intel'});
// One spare desk has a reported network fault (sample facility data)
DESKS.find(d => d.id === 'C6').fault = 'Network port fault reported to facilities (sample)';
const deskById = Object.fromEntries(DESKS.map(d => [d.id, d]));

const SHIRTS = ['#3B5B92','#8C3B4A','#2F6F5E','#6B4E9B','#B5713A','#2D4E6E','#7A7F3A','#9A4F7A','#355C7D','#5D6D7E','#A0522D','#3E7C59','#6C5B7B','#C06C84','#4A6FA5','#8D6E63','#2E4057'];
const SKINS  = ['#7A4B2E','#5C3A21','#C68C62','#E0AC84','#8D5524','#F1C27D','#6B4226','#D9A066','#A86E44','#4E2E1A'];
const HAIRS  = ['#14100D','#2B1D14','#3B2A1E','#1A1A1A','#5A3B22','#0F0D0B','#6E4B2F','#262626'];
const ANALYSTS = [
  ['a0','Grace Appiah','Lead','Shift lead','L1','online'],
  ['a1','Ama Owusu','L3','Incident responder','A1','online'],
  ['a2','Kwame Mensah','L1','Triage analyst','A2','online'],
  ['a3','Lina Haddad','L2','SOC analyst','A3','online'],
  ['a4','Tomás Rivera','L2','SOC analyst','A4','online'],
  ['a5','Priya Nair','L1','Triage analyst','A5','online'],
  ['a6','Jonas Becker','L1','Triage analyst','A6','online'],
  ['a7','Efua Asante','L1','Triage analyst','B1','online'],
  ['a8','Yaw Boateng','L2','SOC analyst','B2','online'],
  ['a9','Chen Wei','L3','Incident responder','B3','online'],
  ['a10','Sara Lindqvist','L2','Email security','B5','online'],
  ['a11','Kofi Adjei','Hunt','Threat hunter','T1','online'],
  ['a12','Nadia Rahman','L2','SOC analyst','C1','online'],
  ['a13','Daniel Okafor','L1','Triage analyst','C2','online'],
  ['a14','Abena Darko','DE','Detection engineer','T2','online'],
  ['a15','Marco Bianchi','L1','Triage analyst','C4','away'],
  ['a16','Inês Duarte','L2','SOC analyst','C5','away'],
].map((r,i) => ({id:r[0], name:r[1], tier:r[2], role:r[3], desk:r[4], presence:r[5], shirt:SHIRTS[i % SHIRTS.length], skin:SKINS[(i*7) % SKINS.length], hair:HAIRS[(i*5) % HAIRS.length]}));
const analystById = Object.fromEntries(ANALYSTS.map(a => [a.id, a]));
const analystAtDesk = id => ANALYSTS.find(a => a.desk === id);

const TPL = [
 {title:'SSH brute force followed by successful login', sev:'high', rule:40112, level:12, groups:'sshd, authentication_success', tactic:'Credential Access', tech:'T1110', techName:'Brute Force', desc:'More than 40 failed SSH logins from one external address, then a successful login for the same account.'},
 {title:'Encoded PowerShell command executed', sev:'medium', rule:92057, level:10, groups:'sysmon, windows', tactic:'Execution', tech:'T1059.001', techName:'PowerShell', desc:'PowerShell started with -EncodedCommand as a child of an Office process.'},
 {title:'Possible ransomware: mass file changes on share', sev:'critical', rule:100210, level:15, groups:'syscheck, ransomware', tactic:'Impact', tech:'T1486', techName:'Data Encrypted for Impact', desc:'File integrity monitoring saw more than 900 files renamed with a new extension within 3 minutes.'},
 {title:'New local administrator account created', sev:'high', rule:60154, level:12, groups:'windows, account_changed', tactic:'Persistence', tech:'T1136.001', techName:'Create Account: Local Account', desc:'A new user was added to the local Administrators group outside a change window.'},
 {title:'Outbound connection to known malicious IP', sev:'high', rule:100320, level:12, groups:'firewall, threat_intel', tactic:'Command and Control', tech:'T1071', techName:'Application Layer Protocol', desc:'Host contacted an address listed on the threat intel feed for a commodity botnet.'},
 {title:'Web shell indicators on web server', sev:'critical', rule:31516, level:14, groups:'web, attack', tactic:'Persistence', tech:'T1505.003', techName:'Web Shell', desc:'A new .php file appeared in the upload directory and is receiving POST requests with command parameters.'},
 {title:'/etc/passwd modified outside change window', sev:'medium', rule:550, level:9, groups:'syscheck, fim', tactic:'Persistence', tech:'T1098', techName:'Account Manipulation', desc:'Integrity checksum changed for /etc/passwd with no matching change ticket.'},
 {title:'RDP brute force from external address', sev:'low', rule:60204, level:10, groups:'windows, authentication_failures', tactic:'Credential Access', tech:'T1110.001', techName:'Password Guessing', desc:'Repeated RDP logon failures from one address.'},
 {title:'Malware detected by VirusTotal integration', sev:'critical', rule:87105, level:12, groups:'virustotal', tactic:'Execution', tech:'T1204.002', techName:'User Execution: Malicious File', desc:'A downloaded file was flagged by 38 antivirus engines on VirusTotal.'},
 {title:'Impossible travel sign-in (Microsoft 365)', sev:'medium', rule:91545, level:10, groups:'office365, authentication', tactic:'Initial Access', tech:'T1078', techName:'Valid Accounts', desc:'Two successful sign-ins for one account from countries 5,000 km apart within 20 minutes.'},
 {title:'Internal host scanning the network', sev:'medium', rule:40601, level:10, groups:'ids, recon', tactic:'Discovery', tech:'T1046', techName:'Network Service Discovery', desc:'One workstation connected to more than 300 internal hosts on common service ports.'},
 {title:'Microsoft Defender real-time protection disabled', sev:'medium', rule:62152, level:12, groups:'windows, defender', tactic:'Defense Evasion', tech:'T1562.001', techName:'Disable or Modify Tools', desc:'Real-time protection was turned off by a local user.'},
 {title:'Kerberoasting: unusual service ticket requests', sev:'high', rule:100450, level:13, groups:'windows, kerberos', tactic:'Credential Access', tech:'T1558.003', techName:'Kerberoasting', desc:'One account requested RC4 service tickets for 27 service accounts in 2 minutes.'},
 {title:'DNS tunneling suspected', sev:'medium', rule:100510, level:11, groups:'dns, exfiltration', tactic:'Exfiltration', tech:'T1048', techName:'Exfiltration Over Alternative Protocol', desc:'High-entropy subdomain queries to a newly registered domain at a steady rate.'},
 {title:'Critical CVE on internet-facing host', sev:'high', rule:23506, level:14, groups:'vulnerability-detector', tactic:'Initial Access', tech:'T1190', techName:'Exploit Public-Facing Application', desc:'Vulnerability detection reported a CVSS 9.8 CVE on an exposed service.'},
 {title:'Suspicious scheduled task created', sev:'low', rule:92154, level:8, groups:'sysmon, windows', tactic:'Persistence', tech:'T1053.005', techName:'Scheduled Task', desc:'A scheduled task runs a script from the user temp folder every 10 minutes.'},
 {title:'Phishing link clicked', sev:'medium', rule:100620, level:10, groups:'proxy, phishing', tactic:'Initial Access', tech:'T1566.002', techName:'Spearphishing Link', desc:'A user opened a link from a reported phishing email and the proxy shows a credential form loaded.'},
 {title:'Unusual sudo to root', sev:'low', rule:5402, level:8, groups:'sudo, syslog', tactic:'Privilege Escalation', tech:'T1548.003', techName:'Sudo and Sudo Caching', desc:'A service account ran sudo su - for the first time in 90 days.'},
 {title:'Wazuh agent stopped reporting', sev:'medium', rule:504, level:7, groups:'wazuh, agent', tactic:'Defense Evasion', tech:'T1562.001', techName:'Disable or Modify Tools', desc:'The agent stopped sending keep-alives. This can be maintenance, a crash, or someone disabling monitoring.'},
];
const AGENT_TPL = TPL.length - 1;

