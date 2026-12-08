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

/**
 * Connection definitions. No secrets: passwords, tokens and keys live in the OS keychain,
 * looked up by `secretRef` (defaults to the connection name).
 */
export const ConnectionSchema = z
  .discriminatedUnion('auth', [
    z.strictObject({
      ...base,
      auth: z.literal('password'),
      username: z.string().min(1),
    }),
    z.strictObject({
      ...base,
      auth: z.literal('oauthWeb'),
      clientId: z.string().min(1),
      callbackPort: z.number().int().positive().default(1717),
    }),
    z.strictObject({
      ...base,
      auth: z.literal('oauthJwt'),
      clientId: z.string().min(1),
      username: z.string().min(1),
      certPath: z.string().min(1),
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
  });
export type Connection = z.infer<typeof ConnectionSchema>;

export type ConnectionAuth = Connection['auth'];

/** Secrets per auth type. Held in memory / OS keychain only; never persisted to YAML. */
export interface ConnectionSecretsByAuth {
  password: { password?: string; securityToken?: string };
  oauthWeb: { refreshToken?: string };
  oauthJwt: { privateKey?: string };
}
export type ConnectionSecretKey = {
  [A in ConnectionAuth]: keyof ConnectionSecretsByAuth[A];
}[ConnectionAuth];

export const SECRET_KEYS_BY_AUTH = {
  password: ['password', 'securityToken'],
  oauthWeb: ['refreshToken'],
  oauthJwt: ['privateKey'],
} as const satisfies { [A in ConnectionAuth]: readonly (keyof ConnectionSecretsByAuth[A])[] };

export function secretRefOf(conn: Connection): string {
  return conn.secretRef ?? conn.name;
}
