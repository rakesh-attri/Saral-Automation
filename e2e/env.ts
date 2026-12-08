import { ConnectionSchema, type Connection } from '@saral/model';

/**
 * Dev-org connection for e2e. Uses SARAL_SF_CLI_ALIAS (a `sf org login web --alias …` session) when
 * set, else OAuth JWT: SARAL_SF_CLIENT_ID, SARAL_SF_USERNAME, SARAL_SF_JWT_KEY_FILE
 * (+ optional SARAL_SF_LOGIN_URL). Returns a skip reason when nothing is configured.
 */
const e = (k: string) => process.env[`SARAL_SF_${k}`] || undefined;

export function connectionFromEnv(): Connection | string {
  const alias = e('CLI_ALIAS');
  if (alias) return ConnectionSchema.parse({ name: 'E2E', auth: 'sfCli', alias });
  const clientId = e('CLIENT_ID');
  const username = e('USERNAME');
  const certPath = e('JWT_KEY_FILE');
  if (clientId && username && certPath)
    return ConnectionSchema.parse({
      name: 'E2E',
      auth: 'oauthJwt',
      clientId,
      username,
      certPath,
      loginUrl: e('LOGIN_URL') ?? 'https://login.salesforce.com',
    });
  return 'Set SARAL_SF_CLI_ALIAS, or SARAL_SF_CLIENT_ID + SARAL_SF_USERNAME + SARAL_SF_JWT_KEY_FILE';
}
