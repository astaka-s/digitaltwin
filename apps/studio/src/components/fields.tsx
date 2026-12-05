import { useEffect, useState } from 'react';

/** Text that commits on every keystroke (the draft is cheap to update). */
export function TextIn({ value, onChange, placeholder, className = '', mono, label }: { value: string | undefined; onChange: (v: string) => void; placeholder?: string; className?: string; mono?: boolean; label?: string }) {
  return <input aria-label={label} className={`field field-sm ${mono ? 'font-mono' : ''} ${className}`} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

/** Number that commits when it parses; empty clears it (undefined). */
export function NumIn({ value, onChange, placeholder, className = '', label, step }: { value: number | undefined; onChange: (v: number | undefined) => void; placeholder?: string; className?: string; label?: string; step?: number }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    if (Number(text) !== value && !(text === '' && value === undefined)) setText(value === undefined ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      step={step}
      className={`field field-sm tabular ${className}`}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') onChange(undefined);
        else if (Number.isFinite(Number(t))) onChange(Number(t));
      }}
    />
  );
}

export function Select<T extends string>({ value, options, onChange, className = '', label }: { value: T | undefined; options: readonly (T | { value: T; label: string })[]; onChange: (v: T) => void; className?: string; label?: string }) {
  return (
    <select aria-label={label} className={`field field-sm ${className}`} value={value ?? ''} onChange={(e) => onChange(e.target.value as T)}>
      {value === undefined && <option value="">—</option>}
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        return (
          <option key={v} value={v}>
            {typeof o === 'string' ? o : o.label}
          </option>
        );
      })}
    </select>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] items-start gap-2 py-1">
      <div className="pt-1 text-[11.5px] text-ink-300" title={hint}>
        {label}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
