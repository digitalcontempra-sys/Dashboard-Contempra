import { useEffect, useId, useRef, useState } from "react";

type Props = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Suggestions, in the order to show them. Any other text can still be typed. */
  options: string[];
  placeholder?: string;
  disabled?: boolean;
};

/**
 * Text field with suggestions: a round arrow button (always visible) opens the whole list, typing
 * narrows it to the names that contain the text. ↑/↓ move, Enter picks, Escape or a click outside closes.
 */
export function Combobox({ id, value, onChange, options, placeholder, disabled }: Props) {
  const [open, setOpen] = useState(false);
  // Typing filters; the arrow shows everything.
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(-1);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = `${useId()}-list`;

  const q = filter.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function show(withFilter: string) {
    setFilter(withFilter);
    setActive(-1);
    setOpen(true);
  }

  function pick(option: string) {
    onChange(option);
    setOpen(false);
    input.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show("");
      if (shown.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + step + shown.length) % shown.length);
    } else if (e.key === "Enter" && open && active >= 0 && shown[active] !== undefined) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation(); // an open list closes first, not the card around it
      setOpen(false);
    }
  }

  const expanded = open && shown.length > 0;
  return (
    <div ref={wrap} className="relative min-w-0">
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className="field pr-12"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value);
          show(e.target.value);
        }}
        onKeyDown={onKeyDown}
        // Tab or a tap elsewhere closes the list (the arrow and the options keep focus inside).
        onBlur={(e) => {
          if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label={open ? "Hide options" : "Show options"}
        onClick={() => (open ? setOpen(false) : (show(""), input.current?.focus()))}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-text-2 hover:text-text disabled:opacity-40"
      >
        <span className="grid size-7 place-items-center rounded-full border-2 border-current">
          <svg viewBox="0 0 24 24" className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          className="glass-strong absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-x-hidden overflow-y-auto rounded-xl border border-border py-1 shadow-lg"
        >
          {shown.map((o, i) => (
            <li
              key={o}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keeps focus in the input so the pick is not lost to a blur.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              className={`cursor-pointer px-3.5 py-2.5 text-[15px] break-words ${i === active ? "bg-accent-soft text-accent" : "hover:bg-surface-2"} ${o === value ? "font-semibold" : ""}`}
            >
              {o}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
