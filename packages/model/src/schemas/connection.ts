import { z } from 'zod';
import { NameSchema, findSecretKeys } from './common';

const base = {
  name: NameSchema,
  loginUrl: z.url().default('https://login.salesforce.com'),
  description: z.string().optional(),
  apiVersion: z
    .string()
    .regex(/^\d+\.0$/, 'API version must look like 62.0')
    .default('62.0'),
  /** Keychain lookup key; defaults to the connection name. */
  secretRef: z.string().optional(),
};

/** `sf` CLI alias or username; restricted so it is safe to pass as a CLI argument. */
export const CliAliasSchema = z
  .string()
  .regex(/^[\w.@+-]+$/, 'Alias may use letters, digits and . @ + - _');

/**
 * Connection definitions. No secrets: tokens, client secrets and keys live in the OS keychain,
 * looked up by `secretRef` (defaults to the connection name). Username/password (SOAP login()
 * or the OAuth password flow) is deliberately not supported — Salesforce is retiring it.
 */
export const ConnectionSchema = z
  .discriminatedUnion('auth', [
    z.strictObject({
      ...base,
      auth: z.literal('oauthWeb'),
      clientId: z.string().min(1),
      callbackPort: z.number().int().min(1024).max(65535).default(1717),
    }),
    z.strictObject({
      ...base,
      auth: z.literal('oauthJwt'),
      clientId: z.string().min(1),
      username: z.string().min(1),
      /** Private key file (PEM); relative paths resolve against the project root. */
      certPath: z.string().min(1),
    }),
    z.strictObject({
      ...base,
      auth: z.literal('oauthClientCredentials'),
      clientId: z.string().min(1),
    }),
    z.strictObject({
      ...base,
      auth: z.literal('sfCli'),
      alias: CliAliasSchema,
    }),
  ])
  .superRefine((value, ctx) => {
    for (const path of findSecretKeys(value)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'Secrets are not allowed in project files; store them in the OS keychain',
      });
    }
    if (
      value.auth === 'oauthClientCredentials' &&
      /\/\/(login|test)\.salesforce\.com/.test(value.loginUrl)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['loginUrl'],
        message: 'Client Credentials needs the org My Domain URL, not login/test.salesforce.com',
      });
    }
  });
export type Connection = z.infer<typeof ConnectionSchema>;
export type ConnectionAuth = Connection['auth'];

/** Secrets per auth type. Held in memory / OS keychain only; never persisted to YAML. */
export interface ConnectionSecretsByAuth {
  oauthWeb: { refreshToken?: string; clientSecret?: string };
  oauthJwt: { privateKey?: string };
  oauthClientCredentials: { clientSecret?: string };
  sfCli: Record<never, string>;
}

export const SECRET_KEYS_BY_AUTH = {
  oauthWeb: ['refreshToken', 'clientSecret'],
  oauthJwt: ['privateKey'],
  oauthClientCredentials: ['clientSecret'],
  sfCli: [],
} as const satisfies { [A in ConnectionAuth]: readonly (keyof ConnectionSecretsByAuth[A])[] };

export function secretRefOf(conn: Connection): string {
  return conn.secretRef ?? conn.name;
}
