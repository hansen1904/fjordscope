import { useState } from "react";

type Props = {
  fields: Record<string, string>;
  /** Adds a filter for the value; exclude hides matching entries instead. */
  onFilter?: (field: string, value: string, exclude: boolean) => void;
};

export function Attributes({ fields, onFilter }: Props) {
  const [find, setFind] = useState("");
  const entries = Object.entries(fields)
    .filter(([k, v]) => `${k} ${v}`.toLowerCase().includes(find.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="attrs">
      {Object.keys(fields).length > 8 && (
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find an attribute" aria-label="Find an attribute" />
      )}
      <dl>
        {entries.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
            <span className="actions">
              {onFilter && (
                <>
                  <button title={`Filter by ${k}`} aria-label={`Filter by ${k}`} onClick={() => onFilter(k, v, false)}>
                    +
                  </button>
                  <button title={`Exclude ${k}`} aria-label={`Exclude ${k}`} onClick={() => onFilter(k, v, true)}>
                    −
                  </button>
                </>
              )}
            </span>
          </div>
        ))}
      </dl>
      {!entries.length && <p className="empty">No attributes</p>}
    </div>
  );
}
