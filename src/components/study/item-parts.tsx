// Pieces shared by Practice and the mock-exam review.

export type ChoiceState = "idle" | "selected" | "right" | "wrong" | "dim";

export function Choice(props: {
  letter: string;
  text: string;
  lang: string;
  state: ChoiceState;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const { state } = props;
  const box = {
    idle: "border-border hover:border-brand hover:bg-brand-soft",
    selected: "border-brand bg-brand-soft",
    right: "border-right bg-right/10",
    wrong: "border-wrong bg-wrong/10",
    dim: "border-border opacity-60",
  }[state];
  const bubble = {
    idle: "border-text/60 text-text",
    selected: "border-brand bg-brand text-brand-ink",
    right: "border-right bg-right text-white",
    wrong: "border-wrong bg-wrong text-white",
    dim: "border-border text-muted",
  }[state];
  const suffix =
    state === "right" ? " — correct answer" : state === "wrong" ? " — your answer, wrong" : state === "selected" ? " — selected" : "";
  const cls = `flex min-h-12 w-full items-center gap-3 rounded-xl border-2 px-3 py-2.5 text-left transition ${box}`;
  const inner = (
    <>
      {/* Answer-sheet bubble */}
      <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-full border-2 text-sm font-bold ${bubble}`}>
        {props.letter}
      </span>
      <span lang={props.lang === "fil" ? "fil" : "en"}>{props.text}</span>
    </>
  );
  if (!props.onClick) {
    // Read-only (answer review): a list item, not a button.
    return (
      <li className={cls} aria-label={`${props.letter}. ${props.text}${suffix}`}>
        {inner}
      </li>
    );
  }
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-disabled={props.disabled}
      aria-pressed={state === "selected" ? true : state === "idle" ? false : undefined}
      aria-label={`${props.letter}. ${props.text}${suffix}`}
      className={cls}
    >
      {inner}
    </button>
  );
}

export function Box({ tone, title, children }: { tone: "wrong" | "right" | "tip"; title: string; children: React.ReactNode }) {
  const styles = { wrong: "border-wrong bg-wrong/5", right: "border-right bg-right/5", tip: "border-sun bg-sun/15" }[tone];
  return (
    <section className={`rounded-xl border-l-4 px-4 py-3 ${styles}`}>
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 leading-relaxed">{children}</p>
    </section>
  );
}

export function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium capitalize text-text">{children}</span>;
}

