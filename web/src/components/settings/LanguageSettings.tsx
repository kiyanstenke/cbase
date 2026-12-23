"use client";

import { Overline } from "@/components/CbKit";
import { ChoiceCard } from "@/components/settings/SettingsKit";
import { setLang, useLang, useT, type Lang } from "@/lib/i18n";

// Settings page "Language": switch German/English. Takes effect at once on the whole interface (useT re-render) and reports the
// choice to the backend.

const OPTIONS: { value: Lang; native: string }[] = [
  { value: "de", native: "Deutsch" },
  { value: "en", native: "English" },
];

export function LanguageSettings() {
  const t = useT();
  const lang = useLang();

  return (
    <div>
      <section>
        <Overline>{t("Interface language")}</Overline>
        <div className="grid grid-cols-2 gap-2.5">
          {OPTIONS.map((o) => (
            <ChoiceCard
              key={o.value}
              title={o.native}
              active={lang === o.value}
              onClick={() => setLang(o.value)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
