"use client";
import { useState } from "react";

/** Editable list: each item can be edited in place or removed; new items are added below. */
export function ListEditor({ items, onChange, placeholder = "Add an item" }: { items: string[]; onChange: (next: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !items.some((i) => i.toLowerCase() === v.toLowerCase())) onChange([...items, v]);
    setDraft("");
  };
  return (
    <div className="list-editor">
      {items.map((item, i) => (
        <div className="row list-item" key={`${i}-${item}`}>
          <input defaultValue={item} aria-label={`Edit ${item}`}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== item) onChange(v ? items.map((x, j) => (j === i ? v : x)) : items.filter((_, j) => j !== i)); }} />
          <button title="Remove" aria-label={`Remove ${item}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      {items.length === 0 && <div className="muted small">Nothing yet.</div>}
      <div className="row list-item">
        <input value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button className="primary" onClick={add} disabled={!draft.trim()}>Add</button>
      </div>
    </div>
  );
}
