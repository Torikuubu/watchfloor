/* Analyst terminal: parsing and redaction. No app state.
   On a server, the browser sends the parsed {name, args, flags}; the server parses
   again with the same function and never trusts the browser's copy. */
import {cleanText} from './validate.js';
import {MIN, HR} from './format.js';
// text -> {name, args, flags}. Quotes group words; --key=value, --key value, --flag and -f are flags.
export function termParse(line){
  const toks = [], re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m;
  const src = cleanText(line, 500);
  while ((m = re.exec(src))) toks.push(m[1] ?? m[2] ?? m[3]);
  const name = (toks.shift() || '').toLowerCase(), args = [], flags = {};
  for (let k = 0; k < toks.length; k++){
    const t = toks[k];
    const lf = t.match(/^--([a-z][\w-]*)(?:=(.*))?$/i), sf = t.match(/^-([a-z])$/i);
    if (lf){
      const key = lf[1].toLowerCase();
      if (lf[2] !== undefined) flags[key] = lf[2];
      else if (k + 1 < toks.length && !/^--?[a-z]/i.test(toks[k + 1])) flags[key] = toks[++k];
      else flags[key] = true;
    } else if (sf) flags[sf[1].toLowerCase()] = true;
    else args.push(t);
  }
  return {name, args, flags};
}
// "30m", "4h", "7d" -> milliseconds, or null
export const termDur = s => { const m = String(s || '').match(/^(\d{1,4})(m|h|d)$/i); return m ? +m[1] * {m:MIN, h:HR, d:24 * HR}[m[2].toLowerCase()] : null; };
// Hides anything that looks like a password, token or key before a command is shown or stored
export const termRedact = s => s.replace(/((?:password|passwd|pwd|secret|token|api[-_]?key|key)\s*[=:]\s*)\S+/gi, '$1***').replace(/\b(?:eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|[A-Za-z0-9+/]{40,}={0,2})\b/g, '***');
