/* ---------- MITRE ATT&CK coverage (sample rule counts per technique) */
const ATTACK = [
  ['Reconnaissance', [['T1595','Active Scanning',1],['T1592','Gather Victim Host Information',0],['T1589','Gather Victim Identity Information',0],['T1598','Phishing for Information',1]]],
  ['Resource Development', [['T1583','Acquire Infrastructure',0],['T1588','Obtain Capabilities',0],['T1585','Establish Accounts',0]]],
  ['Initial Access', [['T1190','Exploit Public-Facing Application',4],['T1566','Phishing',3],['T1078','Valid Accounts',5],['T1133','External Remote Services',2],['T1189','Drive-by Compromise',1],['T1195','Supply Chain Compromise',0]]],
  ['Execution', [['T1059','Command and Scripting Interpreter',6],['T1204','User Execution',3],['T1047','Windows Management Instrumentation',2],['T1053','Scheduled Task/Job',3],['T1569','System Services',1],['T1203','Exploitation for Client Execution',0]]],
  ['Persistence', [['T1136','Create Account',3],['T1098','Account Manipulation',2],['T1505','Server Software Component',2],['T1547','Boot or Logon Autostart Execution',4],['T1543','Create or Modify System Process',2],['T1053','Scheduled Task/Job',3]]],
  ['Privilege Escalation', [['T1548','Abuse Elevation Control Mechanism',3],['T1068','Exploitation for Privilege Escalation',1],['T1055','Process Injection',1],['T1078','Valid Accounts',5]]],
  ['Defense Evasion', [['T1562','Impair Defenses',4],['T1070','Indicator Removal',2],['T1027','Obfuscated Files or Information',1],['T1036','Masquerading',1],['T1218','System Binary Proxy Execution',2],['T1112','Modify Registry',3]]],
  ['Credential Access', [['T1110','Brute Force',5],['T1003','OS Credential Dumping',2],['T1558','Steal or Forge Kerberos Tickets',2],['T1555','Credentials from Password Stores',0],['T1552','Unsecured Credentials',1],['T1621','Multi-Factor Authentication Request Generation',0]]],
  ['Discovery', [['T1046','Network Service Discovery',2],['T1087','Account Discovery',1],['T1082','System Information Discovery',1],['T1018','Remote System Discovery',0],['T1083','File and Directory Discovery',0]]],
  ['Lateral Movement', [['T1021','Remote Services',3],['T1570','Lateral Tool Transfer',0],['T1550','Use Alternate Authentication Material',0],['T1210','Exploitation of Remote Services',1]]],
  ['Collection', [['T1005','Data from Local System',0],['T1039','Data from Network Shared Drive',1],['T1114','Email Collection',1],['T1560','Archive Collected Data',0]]],
  ['Command and Control', [['T1071','Application Layer Protocol',2],['T1105','Ingress Tool Transfer',2],['T1572','Protocol Tunneling',0],['T1090','Proxy',1],['T1219','Remote Access Software',1],['T1568','Dynamic Resolution',1]]],
  ['Exfiltration', [['T1048','Exfiltration Over Alternative Protocol',2],['T1041','Exfiltration Over C2 Channel',1],['T1567','Exfiltration Over Web Service',0]]],
  ['Impact', [['T1486','Data Encrypted for Impact',3],['T1490','Inhibit System Recovery',2],['T1489','Service Stop',1],['T1485','Data Destruction',1],['T1499','Endpoint Denial of Service',0]]],
];
const COV_TIPS = {
  'Reconnaissance':'Most reconnaissance happens outside your network. Send web server and firewall logs to Wazuh and alert on scanning patterns.',
  'Resource Development':'This happens on attacker infrastructure, so endpoint rules cannot see it. Use threat intel feeds (for example through MISP) to flag new attacker domains and IPs.',
  'Initial Access':'Forward VPN, email gateway and web server logs, and turn on vulnerability detection for exposed hosts.',
  'Execution':'Turn on Sysmon (Event IDs 1 and 7) or auditd execve rules and alert on unusual parent and child processes.',
  'Persistence':'Watch autoruns, services and scheduled tasks with Sysmon (Event IDs 12-14) and file integrity monitoring on startup folders.',
  'Privilege Escalation':'Collect sudo, UAC and Windows 4672/4688 events and alert on first-time privilege use.',
  'Defense Evasion':'Alert when security tools, logging or audit policy change (Windows 1102 and 4719, Defender 5001).',
  'Credential Access':'Collect Windows 4768, 4769 and 4625, watch LSASS access with Sysmon Event ID 10, and alert on MFA push floods from your identity provider.',
  'Discovery':'Correlate bursts of net, whoami, nltest and LDAP queries from one host or account.',
  'Lateral Movement':'Collect Windows 4624 logon types 3 and 10 and SMB file copies, and alert on admin share use between workstations.',
  'Collection':'Use file integrity monitoring on sensitive shares and alert on large archives (7z, rar, zip) created by users.',
  'Command and Control':'Forward DNS and proxy logs and match them against threat intel. Alert on beaconing and rare remote-access tools.',
  'Exfiltration':'Alert on large outbound transfers and uploads to personal cloud storage in proxy logs.',
  'Impact':'Alert on vssadmin and wbadmin deletions, mass file renames and backup services being stopped.',
};

