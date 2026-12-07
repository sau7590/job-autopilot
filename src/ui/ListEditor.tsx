"use client";
import { useState } from "react";

/** Compact tag box: each item is a pill with ×; type and press Enter (or paste a comma list) to add. */
export function ListEditor({ items, onChange, placeholder = "Add an item" }: { items: string[]; onChange: (next: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const fresh = raw.split(/[,\n]/).map((v) => v.trim()).filter((v) => v && !items.some((i) => i.toLowerCase() === v.toLowerCase()));
    if (fresh.length) onChange([...items, ...new Set(fresh)]);
    setDraft("");
  };
  return (
    <div className="tagbox">
      {items.map((item, i) => (
        <span className="tag" key={`${i}-${item}`}>
          {item}
          <button type="button" title={`Remove ${item}`} aria-label={`Remove ${item}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>×</button>
        </span>
      ))}
      <input value={draft} placeholder={placeholder} aria-label={placeholder}
        onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); } else if (e.key === "Backspace" && !draft && items.length) onChange(items.slice(0, -1)); }}
        onBlur={() => draft.trim() && add(draft)} />
    </div>
  );
}
