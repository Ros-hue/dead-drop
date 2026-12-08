import { getRecord, getAllRecords, putRecord } from './db.js';

const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto is unavailable. Open DeadDrop on HTTPS or localhost in a modern browser.');
  return crypto.subtle;
};

export function uid(prefix = 'dd') {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJSON(item)).join(',')}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJSON(value[key])}`).join(',')}}`;
}

function toBase64Url(bytes) {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < array.length; i += 0x8000) {
    binary += String.fromCharCode(...array.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function hashText(text) {
  const digest = await subtle().digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashObject(value) {
  return hashText(canonicalJSON(value));
}

export async function createOrLoadIdentity(name, role) {
  const existing = await getRecord('identity', 'local');
  if (existing?.privateKey && existing?.publicJwk) {
    const localRosterEntry = await getRecord('roster', existing.deviceId);
    if (!localRosterEntry) {
      await putRecord('roster', {
        id: existing.deviceId, deviceId: existing.deviceId, name: existing.name, role: existing.role,
        keyId: existing.keyId, publicJwk: existing.publicJwk, trustedAt: existing.createdAt, isLocal: true
      });
    }
    return existing;
  }

  const generated = await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateJwkExport = await subtle().exportKey('jwk', generated.privateKey);
  const publicJwk = await subtle().exportKey('jwk', generated.publicKey);
  const privateKey = await subtle().importKey(
    'jwk', privateJwkExport,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  // Drop the temporary export. The persisted private CryptoKey is non-extractable.
  Object.keys(privateJwkExport).forEach((key) => { privateJwkExport[key] = ''; });

  const keyId = (await hashText(canonicalJSON(publicJwk))).slice(0, 20);
  const identity = {
    id: 'local',
    deviceId: uid('device'),
    name: name.trim(),
    role: role.trim(),
    keyId,
    publicJwk,
    privateKey,
    createdAt: new Date().toISOString()
  };
  await putRecord('identity', identity);
  await putRecord('roster', {
    id: identity.deviceId,
    deviceId: identity.deviceId,
    name: identity.name,
    role: identity.role,
    keyId: identity.keyId,
    publicJwk: identity.publicJwk,
    trustedAt: identity.createdAt,
    isLocal: true
  });
  return identity;
}

export async function getLocalIdentity() {
  return getRecord('identity', 'local');
}

export function identityPayload(identity) {
  return {
    type: 'deaddrop.identity',
    version: 1,
    deviceId: identity.deviceId,
    name: identity.name,
    role: identity.role,
    keyId: identity.keyId,
    publicJwk: identity.publicJwk,
    createdAt: identity.createdAt
  };
}

export async function signData(identity, data) {
  const signature = await subtle().sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    identity.privateKey,
    new TextEncoder().encode(canonicalJSON(data))
  );
  return toBase64Url(signature);
}

export async function verifyData(publicJwk, data, signature) {
  try {
    const publicKey = await subtle().importKey(
      'jwk', publicJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['verify']
    );
    return await subtle().verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      fromBase64Url(signature),
      new TextEncoder().encode(canonicalJSON(data))
    );
  } catch {
    return false;
  }
}

export async function trustIdentityPayload(payload) {
  if (!payload || payload.type !== 'deaddrop.identity' || payload.version !== 1) {
    throw new Error('This QR code is not a supported DeadDrop identity card.');
  }
  if (!payload.deviceId || !payload.name || !payload.keyId || !payload.publicJwk?.x || !payload.publicJwk?.y) {
    throw new Error('Identity card is missing required public-key information.');
  }
  const expectedKeyId = (await hashText(canonicalJSON(payload.publicJwk))).slice(0, 20);
  if (expectedKeyId !== payload.keyId) throw new Error('Identity key fingerprint does not match.');
  // Validate that the JWK is a usable P-256 verification key.
  await subtle().importKey('jwk', payload.publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const existing = await getRecord('roster', payload.deviceId);
  if (existing?.keyId === payload.keyId) return { ...existing, alreadyTrusted: true };
  if (existing && existing.keyId !== payload.keyId) {
    throw new Error('This device ID is already registered with a different key. Ask the team member to regenerate their identity.');
  }
  const record = {
    id: payload.deviceId,
    deviceId: payload.deviceId,
    name: String(payload.name).slice(0, 80),
    role: String(payload.role || 'Team member').slice(0, 80),
    keyId: payload.keyId,
    publicJwk: payload.publicJwk,
    trustedAt: new Date().toISOString(),
    isLocal: false
  };
  await putRecord('roster', record);
  return record;
}

export async function findTrustedKey(keyId) {
  const roster = await getAllRecords('roster');
  return roster.find((entry) => entry.keyId === keyId) || null;
}
