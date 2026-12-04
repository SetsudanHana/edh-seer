import type { ReactNode } from "react";

/** ONE SECTION OF THE NEW REPORT. Every section says what its words mean (`glossary`) and how much of the deck it rests on
 *  (`readShare`); both are required, so a section that has neither does not typecheck (#1923). */
export interface NextSectionProps {
  id: string;
  title: string;
  /** One plain sentence: what this section is, in words a first-time reader knows. */
  glossary: string;
  /** How much of the deck this section's figures rest on, already built as a line (or a few) of content. */
  readShare: ReactNode;
  children?: ReactNode;
  /** The section's content needs the page's width (the deck map's two columns), not a line of prose's. */
  wide?: boolean;
}

export function NextSection({ id, title, glossary, readShare, children, wide = false }: NextSectionProps): React.JSX.Element {
  return (
    <section aria-labelledby={`${id}-heading`} className={`flex flex-col gap-3 ${wide ? "" : "max-w-[68ch]"}`}>
      <h2 id={`${id}-heading`} className="t-section">{title}</h2>
      <p className="text-sm text-(--muted)">{glossary}</p>
      <div className="flex flex-col gap-2">{readShare}</div>
      {children}
    </section>
  );
}
