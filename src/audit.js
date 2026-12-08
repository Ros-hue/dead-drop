import { getAllRecords, putRecord } from './db.js';
import { uid, hashObject, signData, verifyData, findTrustedKey } from './crypto.js';

export async function appendAudit(identity, action, details = {}) {
  const events = (await getAllRecords('audit')).sort((a, b) => a.seq - b.seq);
  const previous = events.at(-1);
  const core = {
    id: uid('evt'),
    seq: (previous?.seq || 0) + 1,
    createdAt: new Date().toISOString(),
    prevHash: previous?.hash || 'GENESIS',
    actor: { deviceId: identity.deviceId, name: identity.name, keyId: identity.keyId },
    action,
    details
  };
  const hash = await hashObject(core);
  const signature = await signData(identity, { hash });
  const event = { ...core, hash, signature };
  await putRecord('audit', event);
  return event;
}

export async function verifyAuditChain() {
  const events = (await getAllRecords('audit')).sort((a, b) => a.seq - b.seq);
  let previousHash = 'GENESIS';
  const problems = [];
  for (const event of events) {
    const { hash, signature, ...core } = event;
    if (event.prevHash !== previousHash) problems.push(`Event ${event.seq}: previous hash link is broken.`);
    const calculated = await hashObject(core);
    if (calculated !== hash) problems.push(`Event ${event.seq}: event data hash does not match.`);
    const trusted = await findTrustedKey(event.actor?.keyId);
    if (!trusted) problems.push(`Event ${event.seq}: actor key is not in the local trusted roster.`);
    else if (!(await verifyData(trusted.publicJwk, { hash }, signature))) problems.push(`Event ${event.seq}: digital signature is invalid.`);
    previousHash = hash;
  }
  return { valid: problems.length === 0, count: events.length, problems, events };
}
