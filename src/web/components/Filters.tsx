import { useEffect, useState } from "react";
import { useAccountManagers, useDebounced } from "../hooks";
import { Icon } from "./Icon";
import { Segmented, type SegmentItem } from "./Segmented";

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const debounced = useDebounced(text);
  useEffect(() => {
    if (debounced !== value) onChange(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  return (
    <label className="relative block min-w-0 flex-1">
      <span className="sr-only">Search</span>
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-3" />
      <input
        type="search"
        className="field pl-9"
        placeholder="Search work order, customer, project…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  );
}

/**
 * Each person with codes once, by name (value `u:<id>`: all their codes), then the codes in column J
 * nobody owns under "Other". A single code from an old link stays selectable.
 */
export function AccountManagerSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = useAccountManagers();
  const people = data?.people ?? [];
  const other = data?.other ?? [];
  const known = value === "" || people.some((p) => `u:${p.id}` === value) || other.includes(value);
  return (
    <label className="block shrink-0">
      <span className="sr-only">Account Manager</span>
      <select className="field w-auto pr-8" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Account Manager">
        <option value="">All Account Managers</option>
        {people.map((p) => (
          <option key={p.id} value={`u:${p.id}`}>
            {p.name}
          </option>
        ))}
        {!known && <option value={value}>{value.startsWith("u:") ? "Unknown account manager" : value}</option>}
        {other.length > 0 && (
          <optgroup label="Other">
            {other.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  tone,
  compact,
}: {
  tabs: SegmentItem<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  tone?: "brand" | "ink";
  compact?: boolean;
}) {
  return <Segmented items={tabs} value={value} onChange={onChange} label={label} tone={tone} compact={compact} />;
}
