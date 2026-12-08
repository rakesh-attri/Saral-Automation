import type { Connection as SfConnection } from 'jsforce';

export interface OrgInfo {
  orgName: string;
  orgId: string;
  username: string;
  apiVersion: string;
  instanceUrl: string;
}

/** Reads identity + org name; used by "Test connection". */
export async function fetchOrgInfo(conn: SfConnection, apiVersion: string): Promise<OrgInfo> {
  const id = await conn.identity();
  const org = await conn.query<{ Name: string }>('SELECT Name FROM Organization LIMIT 1');
  return {
    orgName: org.records[0]?.Name ?? '',
    orgId: id.organization_id,
    username: id.username,
    apiVersion,
    instanceUrl: conn.instanceUrl,
  };
}
