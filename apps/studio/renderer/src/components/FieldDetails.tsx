import { useEffect, useState } from 'react';
import type { FieldMeta, ObjectMeta, PicklistMeta } from '@saral/model';

interface Props {
  root: string;
  conn: string;
  object: ObjectMeta;
  field: FieldMeta;
}

const isPicklist = (t: string) => t === 'Picklist' || t === 'MultiPicklist';

export function FieldDetails({ root, conn, object, field }: Props) {
  const rts = object.recordTypes.filter((r) => r.available);
  const [rt, setRt] = useState<string | null>(object.defaultRecordTypeId);
  const [picklist, setPicklist] = useState<PicklistMeta | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isPicklist(field.dataType)) return;
    let live = true;
    window.saral
      .metadataPicklists(root, conn, object.apiName, rt)
      .then((all) => live && setPicklist(all.find((p) => p.field === field.apiName) ?? null))
      .catch((e: unknown) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [root, conn, object.apiName, field.apiName, field.dataType, rt]);

  return (
    <div className="field-details" aria-label="Field details">
      <h3>{field.label}</h3>
      <dl>
        <dt>API name</dt>
        <dd>
          <code>
            {object.apiName}.{field.apiName}
          </code>
        </dd>
        <dt>Type</dt>
        <dd>
          {field.dataType}
          {field.length ? ` (${field.length})` : ''}
        </dd>
        {field.referenceTo.length > 0 && (
          <>
            <dt>Lookup to</dt>
            <dd>{field.referenceTo.join(', ')}</dd>
          </>
        )}
        {field.controllerName && (
          <>
            <dt>Controlled by</dt>
            <dd>{field.controllerName}</dd>
          </>
        )}
        {field.inlineHelpText && (
          <>
            <dt>Help text</dt>
            <dd>{field.inlineHelpText}</dd>
          </>
        )}
      </dl>
      <div className="chips">
        {field.required && <span className="chip">required</span>}
        {field.createable && <span className="chip">createable</span>}
        {field.updateable && <span className="chip">updateable</span>}
        {field.calculated && <span className="chip">formula</span>}
        {field.custom && <span className="chip">custom</span>}
      </div>
      {isPicklist(field.dataType) && (
        <section>
          <h4>
            Picklist values{' '}
            {rts.length > 1 && (
              <select
                aria-label="Record type"
                value={rt ?? ''}
                onChange={(e) => {
                  setError(null);
                  setRt(e.target.value);
                }}
              >
                {rts.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
          </h4>
          {error && <p className="error">{error}</p>}
          {picklist ? (
            <ul className="picklist">
              {picklist.values.map((v) => (
                <li key={v.value}>
                  {v.label}
                  {v.value !== v.label && <span className="muted"> ({v.value})</span>}
                  {picklist.defaultValue === v.value && <span className="chip">default</span>}
                </li>
              ))}
            </ul>
          ) : (
            !error && <p className="muted">Loading…</p>
          )}
        </section>
      )}
    </div>
  );
}
