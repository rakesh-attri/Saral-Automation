import type { Connection as SfConnection } from 'jsforce';

/**
 * Minimal REST surface the metadata fetchers need (REST, UI API and Tooling — never SOAP).
 * Paths are relative to `/services/data/v<apiVersion>`.
 */
export interface SfApi {
  get<T>(path: string): Promise<T>;
  /** Runs a Tooling API query, following `nextRecordsUrl`. */
  toolingQuery<T>(soql: string): Promise<T[]>;
  /** Runs a regular SOQL query, following `nextRecordsUrl`. */
  query<T>(soql: string): Promise<T[]>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface QueryPage<T> {
  records: T[];
  done: boolean;
  nextRecordsUrl?: string;
}

/** Wraps a jsforce connection; `request` resolves paths against the instance URL. */
export function sfApiFromConnection(conn: SfConnection, apiVersion: string): SfApi {
  const base = `/services/data/v${apiVersion}`;
  const request = async <T>(url: string): Promise<T> => {
    try {
      return await conn.request<T>({ method: 'GET', url });
    } catch (e) {
      const err = e as { errorCode?: string; message?: string; statusCode?: number };
      throw new ApiError(
        `GET ${url.replace(/[?&]q=.*/, '')} failed: ${err.errorCode ?? ''} ${err.message ?? String(e)}`.trim(),
        err.statusCode,
      );
    }
  };
  const runQuery = async <T>(prefix: string, soql: string): Promise<T[]> => {
    const out: T[] = [];
    let page = await request<QueryPage<T>>(`${base}${prefix}/query?q=${encodeURIComponent(soql)}`);
    out.push(...page.records);
    while (!page.done && page.nextRecordsUrl) {
      page = await request<QueryPage<T>>(page.nextRecordsUrl);
      out.push(...page.records);
    }
    return out;
  };
  return {
    get: (path) => request(`${base}${path}`),
    toolingQuery: (soql) => runQuery('/tooling', soql),
    query: (soql) => runQuery('', soql),
  };
}
