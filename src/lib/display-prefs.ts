// Theme and text size, kept per device. Applied to <html> by an inline script before first paint
// (see app/layout.tsx), and live from Settings.
export const DISPLAY_KEY = "let:display";
export type Theme = "system" | "light" | "dark";
export type TextSize = "normal" | "large" | "xlarge";
export type DisplayPrefs = { theme: Theme; textSize: TextSize };
export const DEFAULT_DISPLAY: DisplayPrefs = { theme: "system", textSize: "normal" };

/** Runs inline in <head>: must stay tiny, self-contained and never throw. */
export const DISPLAY_SCRIPT = `try{var d=JSON.parse(localStorage.getItem("${DISPLAY_KEY}")||"{}"),c=document.documentElement.classList;if(d.theme==="dark"||d.theme==="light")c.add(d.theme);if(d.textSize==="large"||d.textSize==="xlarge")c.add("text-"+d.textSize)}catch(e){}`;

export function applyDisplay(p: DisplayPrefs) {
  const c = document.documentElement.classList;
  c.remove("dark", "light", "text-large", "text-xlarge");
  if (p.theme !== "system") c.add(p.theme);
  if (p.textSize !== "normal") c.add(`text-${p.textSize}`);
}
