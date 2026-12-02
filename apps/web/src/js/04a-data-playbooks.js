/* ---------- playbooks: one per incident type */
const PHASES = ['Triage','Contain','Eradicate','Recover','Close'];
const TPL_PB = ['cred','malware','ransom','account','network','web','account','cred','malware','cred','network','malware','cred','network','web','malware','phish','account','agent'];
const pbDef = (id, name, desc, steps) => ({id, name, desc, steps:steps.map(([phase, text], k) => ({id:id + '-' + k, phase, text}))});
const DEFAULT_PLAYBOOKS = [
  pbDef('ransom','Ransomware','Mass file encryption or renames. Speed matters most: isolate first, investigate second.',[
    ['Triage','Confirm the alert: check the file changes, ransom notes and the affected share'],
    ['Contain','Isolate the affected host from the network (Wazuh active response or EDR)'],
    ['Contain','Disable the user account that made the changes'],
    ['Contain','Check other hosts for the same file extension or ransom note'],
    ['Eradicate','Find how it got in (phishing, RDP, vulnerable service) and close that path'],
    ['Recover','Restore affected files from the last clean backup and check them'],
    ['Close','Tell the incident manager and legal, then write the incident summary']]),
  pbDef('cred','Credential attack','Brute force, password spraying, Kerberoasting or a suspicious sign-in.',[
    ['Triage','Check the source IP reputation and whether any login succeeded'],
    ['Triage','Ask the user whether the activity was theirs'],
    ['Contain','Block the source IP at the firewall or VPN'],
    ['Contain','Reset the password and revoke active sessions and tokens'],
    ['Eradicate','Review what the account accessed after the successful login'],
    ['Recover','Make sure MFA is turned on for the account'],
    ['Close','Record the indicators and tune the rule if it was a false positive']]),
  pbDef('malware','Malware execution','A malicious file, script or tampering with endpoint protection.',[
    ['Triage','Get the file hash and check it on VirusTotal'],
    ['Triage','Review the process tree: parent process, command line and user'],
    ['Contain','Isolate the host and stop the malicious process'],
    ['Eradicate','Remove the file and anything it set up to restart (tasks, services, run keys)'],
    ['Eradicate','Search other agents for the same hash'],
    ['Recover','Run a full scan and put the host back on the network'],
    ['Close','Add the hash to the block list and close the incident']]),
  pbDef('phish','Phishing','A user received, clicked or replied to a phishing email.',[
    ['Triage','Get the original email and check the sender, links and attachments'],
    ['Triage','Find everyone who received or clicked it'],
    ['Contain','Remove the email from all mailboxes'],
    ['Contain','Block the sender domain and URLs at the mail gateway and proxy'],
    ['Contain','Reset passwords for anyone who entered credentials'],
    ['Close','Send a short awareness note to the affected users']]),
  pbDef('web','Web server compromise','Web shells, exploited services or a critical vulnerability on an exposed host.',[
    ['Triage','Confirm the suspicious file or request in the web server logs'],
    ['Contain','Take the site out of the load balancer or block the attacker IP'],
    ['Eradicate','Remove the web shell and check web folders for other new files'],
    ['Eradicate','Patch the vulnerability that was used'],
    ['Recover','Rotate any credentials stored on the server'],
    ['Close','Run a vulnerability scan before putting the site back']]),
  pbDef('account','Suspicious account change','New admins, changed account files or unusual privilege use.',[
    ['Triage','Find who made the change and from which host'],
    ['Triage','Check for a matching change ticket'],
    ['Contain','Revert the change and disable the new or changed account'],
    ['Eradicate','Review admin group membership on the host and the domain'],
    ['Close','Record the outcome and update the change process if needed']]),
  pbDef('network','Suspicious network activity','Scanning, connections to known-bad addresses, tunnelling or exfiltration.',[
    ['Triage','Identify the process making the connections on the host'],
    ['Triage','Check destination IPs and domains against threat intel'],
    ['Contain','Block the destination at the firewall and DNS'],
    ['Contain','Isolate the host if the traffic is confirmed malicious'],
    ['Eradicate','Find and remove the tool or malware causing the traffic'],
    ['Close','Add the indicators to the threat intel feed']]),
  pbDef('agent','Agent not reporting','A Wazuh agent is disconnected or silent.',[
    ['Triage','Check when the agent last reported and whether the host is online'],
    ['Triage','Ask the host owner about planned maintenance or decommissioning'],
    ['Contain','If it was not planned, treat it as possible tampering and check other logs for the host'],
    ['Recover','Restart or reinstall the Wazuh agent and confirm events arrive'],
    ['Close','Remove the agent from Wazuh if the host was decommissioned']]),
];
let PLAYBOOKS = cleanPlaybooks(store.get('playbooks', null)) || clone(DEFAULT_PLAYBOOKS);
const playbookFor = i => PLAYBOOKS.find(p => p.id === TPL_PB[i.tpl]) || null;
function pbProgress(i){
  const pb = playbookFor(i); if (!pb) return {done:0, total:0, pct:0};
  const ids = pb.steps.map(s => s.id), done = (i.done || []).filter(x => ids.includes(x)).length;
  return {done, total:ids.length, pct:ids.length ? done / ids.length * 100 : 0};
}
