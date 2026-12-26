// The decimal sign of the interface language, for numbers written with `toFixed`: "1.2k" in English, "1,2k" in German (an English reader
// takes the comma for a thousands separator). A leaf without imports: lib/agents.ts and lib/skills.ts are run by their tests alone. It
// reads the same place as `getLang` (lib/i18n.ts), the language on <html>.
export const decimal = (fixed: string): string =>
  (typeof document !== "undefined" && document.documentElement.lang === "de" ? fixed.replace(".", ",") : fixed);
