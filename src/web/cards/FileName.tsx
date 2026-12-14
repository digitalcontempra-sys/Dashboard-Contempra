/** The docket's file name, the first thing printers and cutters look for: shown on every card. */
export function FileName({ name, className = "" }: { name: string; className?: string }) {
  return (
    <p className={`flex min-w-0 items-baseline gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1 text-[13px] ${className}`}>
      <span className="shrink-0 font-semibold text-text-3">File:</span>
      <span className="min-w-0 font-mono font-semibold break-all text-text">{name}</span>
    </p>
  );
}
