import { z } from 'zod';
import { NameSchema, VariableValueSchema } from './common';
import { CliAliasSchema, ConnectionSchema, RunAsUserSchema, type Connection } from './connection';

/**
 * Environment override: values that replace a connection's settings for runs in this environment
 * (user name, CLI alias, login URL…). Same keys as the connection file; secrets are not allowed
 * (strict object), and a key that does not fit the connection's auth type fails when applied.
 */
export const ConnectionOverrideSchema = z.strictObject({
  loginUrl: z.url().optional(),
  apiVersion: z
    .string()
    .regex(/^\d+\.0$/, 'API version must look like 62.0')
    .optional(),
  secretRef: z.string().min(1).optional(),
  clientId: z.string().min(1).optional(),
  username: z.string().min(1).optional(),
  certPath: z.string().min(1).optional(),
  callbackPort: z.number().int().min(1024).max(65535).optional(),
  alias: CliAliasSchema.optional(),
  /** Run as user: another user and/or admin connection for this environment. */
  runAs: z
    .strictObject({
      via: NameSchema.optional(),
      user: RunAsUserSchema.optional(),
      site: NameSchema.optional(),
    })
    .optional(),
});
export type ConnectionOverride = z.infer<typeof ConnectionOverrideSchema>;

export const EnvironmentSchema = z.strictObject({
  name: NameSchema,
  description: z.string().optional(),
  /** Alias used in tests → connection name in connections/*.yaml. */
  connections: z.record(z.string(), NameSchema).default({}),
  /** Literals, or Password variables (`{ type: password, key }`). */
  variables: z.record(z.string(), VariableValueSchema).default({}),
  /** Connection name → settings that replace the connection file's for this environment. */
  overrides: z.record(NameSchema, ConnectionOverrideSchema).optional(),
});
export type Environment = z.infer<typeof EnvironmentSchema>;

/** Connection with the environment's override applied; throws when a key does not fit its auth. */
export function applyOverride(
  conn: Connection,
  override: ConnectionOverride | undefined,
): Connection {
  if (!override || Object.keys(override).length === 0) return conn;
  const merged: Record<string, unknown> = { ...conn };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    // runAs is merged key by key, so an environment can change only the user.
    const prev = merged[k];
    merged[k] =
      k === 'runAs' && prev && typeof prev === 'object'
        ? { ...(prev as object), ...(v as object) }
        : v;
  }
  const parsed = ConnectionSchema.safeParse(merged);
  if (!parsed.success)
    throw new Error(
      `Environment override for connection "${conn.name}" (${conn.auth}): ${parsed.error.issues
        .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
        .join('; ')}`,
    );
  return parsed.data;
}
