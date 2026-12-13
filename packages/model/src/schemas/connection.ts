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
  /** Classic mode: which Salesforce UI the browser opens. */
  ui: z.enum(['lightning', 'classic']).default('lightning'),
};

/** `sf` CLI alias or username; restricted so it is safe to pass as a CLI argument. */
export const CliAliasSchema = z
  .string()
  .regex(/^[\w.@+-]+$/, 'Alias may use letters, digits and . @ + - _');

/** User to sign in as: a username (`jane@acme.com`) or a user id (`005…`). */
export const RunAsUserSchema = z.string().min(1);

/** Run as user target: admin connection name and the user to sign in as. */
export const RunAsSchema = z.strictObject({
  via: NameSchema,
  user: RunAsUserSchema,
  /**
   * Experience Cloud site (its name): sign in to the site as the user, a site member such as a
   * customer or partner user, instead of the Lightning app.
   */
  site: NameSchema.optional(),
});
export type RunAs = z.infer<typeof RunAsSchema>;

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
    z.strictObject({
      ...base,
      /** Web connection: a non-Salesforce site opened in a plain browser, no sign-in. */
      auth: z.literal('web'),
      url: z.url(),
    }),
    z.strictObject({
      ...base,
      auth: z.literal('runAs'),
      /** Run as user: sign in as `user` through the session of the admin connection `via`. */
      runAs: RunAsSchema,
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
    if (value.auth === 'runAs' && value.runAs.via === value.name) {
      ctx.addIssue({
        code: 'custom',
        path: ['runAs', 'via'],
        message: 'A Run as user connection needs a different admin connection',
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
  runAs: Record<never, string>;
  web: Record<never, string>;
}

export const SECRET_KEYS_BY_AUTH = {
  oauthWeb: ['refreshToken', 'clientSecret'],
  oauthJwt: ['privateKey'],
  oauthClientCredentials: ['clientSecret'],
  sfCli: [],
  runAs: [],
  web: [],
} as const satisfies { [A in ConnectionAuth]: readonly (keyof ConnectionSecretsByAuth[A])[] };

export function secretRefOf(conn: Connection): string {
  return conn.secretRef ?? conn.name;
}
