import { createHash, createSign, randomBytes } from 'node:crypto';

export const base64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

export interface Pkce {
  verifier: string;
  challenge: string;
}

/** RFC 7636 S256 challenge for a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function createPkce(): Pkce {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: pkceChallenge(verifier) };
}

export interface JwtClaims {
  clientId: string;
  username: string;
  audience: string;
  /** Seconds since epoch; defaults to now. */
  now?: number;
}

/** Builds the RS256 JWT bearer assertion Salesforce expects (iss/sub/aud/exp). */
export function buildJwtAssertion(claims: JwtClaims, privateKeyPem: string): string {
  const now = claims.now ?? Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iss: claims.clientId,
      sub: claims.username,
      aud: claims.audience,
      exp: now + 180,
    }),
  );
  const input = `${header}.${payload}`;
  const signature = createSign('RSA-SHA256').update(input).sign(privateKeyPem, 'base64url');
  return `${input}.${signature}`;
}
