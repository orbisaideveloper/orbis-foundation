import { createHash } from 'node:crypto';

// Portable rule result and receipt contract. A rule never depends on GitHub or Sonar.
export const digest = value => createHash('sha256').update(value).digest('hex');
export function issue({ rule, path, line, endLine = line, severity, message, identity, related = [] }) {
  if (!rule || !path || !Number.isSafeInteger(line) || line < 1 || !identity) throw Error('OQE_INVALID_ISSUE');
  return { rule, path, line, endLine, severity, message, identity: digest(`${rule}\0${path}\0${identity}`), related };
}
export function overlaps(span, changes) {
  return changes.some(({start,end}) => span.line <= end && span.endLine >= start);
}
export function classify(before, after, changes) {
  const prior = new Set(before.map(x => x.identity));
  return after.map(row => ({ ...row, disposition: !prior.has(row.identity) || overlaps(row, changes) || row.related.some(s => overlaps(s, changes)) ? 'NEW_OR_TOUCHED' : 'EXISTING_UNCHANGED' }));
}
export function receipt({base, head, fingerprint, files, findings, supportedRules, excluded, durationMs, scope, limitations}) {
  if (!base || !head || !fingerprint || !Array.isArray(files) || !supportedRules.length || !scope || !Array.isArray(limitations)) throw Error('OQE_INCOMPLETE_RECEIPT');
  const blocking = findings.filter(x => x.disposition === 'NEW_OR_TOUCHED');
  return {schema:'orbis.oqe.preflight.v1',base,head,fingerprint,scope,rules:supportedRules,files,excluded,findings,blockingCount:blocking.length,status:blocking.length?'FAIL':files.length?'PASS_SCOPED':'NO_APPLICABLE_FILES',durationMs, limitations};
}
