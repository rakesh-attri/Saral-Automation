import { z } from 'zod';

export const StepIdSchema = z.string().regex(/^s_[a-z0-9]+$/, 'Step id must look like s_7f2a');
export const NameSchema = z.string().min(1);
/** Salesforce API name (object or field), e.g. Lead, Status, My_Field__c. */
export const ApiNameSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Expected a Salesforce API name');
export const ScalarSchema = z.union([z.string(), z.number(), z.boolean()]);

const SECRET_KEY =
  /^(password|passwd|token|accessToken|refreshToken|secret|clientSecret|privateKey|securityToken|sessionId)$/i;

/** Recursively finds keys that look like secrets. Secrets belong in the OS keychain, never in YAML. */
export function findSecretKeys(
  value: unknown,
  path: (string | number)[] = [],
): (string | number)[][] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findSecretKeys(v, [...path, i]));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [
      ...(SECRET_KEY.test(k) ? [[...path, k]] : []),
      ...findSecretKeys(v, [...path, k]),
    ]);
  }
  return [];
}
