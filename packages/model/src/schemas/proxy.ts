import { z } from 'zod';
import { NameSchema } from './common';

/**
 * Proxy profile (`proxies/<name>.yaml`): proxy the browser and the API calls use. The password,
 * if any, lives in the keychain under `secretRef` (keys `username`, `password`).
 */
export const ProxyProfileSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    name: NameSchema,
    kind: z.enum(['http', 'socks']),
    server: z.string().regex(/^[a-z0-9]+:\/\/[^\s]+$/i, 'Expected scheme://host:port'),
    bypass: z.array(z.string()).default([]),
    secretRef: z.string().min(1).optional(),
  }),
  z.strictObject({ name: NameSchema, kind: z.literal('pac'), pacUrl: z.url() }),
]);
export type ProxyProfile = z.infer<typeof ProxyProfileSchema>;
