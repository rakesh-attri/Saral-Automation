import type { Connection as SfConnection } from 'jsforce';

export interface OrgInfo {
  orgName: string;
  orgId: string;
  username: string;
  apiVersion: string;
  instanceUrl: string;
  /** The connected user's language (`en_US`, `de`…): labels in the Metadata Cache are in it. */
  language?: string | null;
}

/** Reads identity + org name; used by "Test connection". */
export async function fetchOrgInfo(conn: SfConnection, apiVersion: string): Promise<OrgInfo> {
  const id = await conn.identity();
  const org = await conn.query<{ Name: string }>('SELECT Name FROM Organization LIMIT 1');
  const language = (id as { language?: string }).language;
  return {
    orgName: org.records[0]?.Name ?? '',
    orgId: id.organization_id,
    username: id.username,
    apiVersion,
    instanceUrl: conn.instanceUrl,
    ...(language ? { language } : {}),
  };
}
