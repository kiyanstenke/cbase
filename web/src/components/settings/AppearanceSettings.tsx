"use client";

import { setThemeMode, useThemeMode, type ThemeMode } from "@/lib/theme";
import { MoonIcon, SunIcon, SystemIcon } from "@/components/ThemeToggle";
import { Overline } from "@/components/CbKit";
import { TextSizeSlider } from "@/components/TextSize";
import { ChoiceCard } from "@/components/settings/SettingsKit";
import { AccentColorSection } from "@/components/settings/AccentColorSection";
import { CHAT_FONTS, setChatFont, useChatFont } from "@/lib/chatFont";
import { useT } from "@/lib/i18n";

// Settings page "Appearance": the text size of the whole app and the colour scheme. Both are device preferences (localStorage),
// both take effect at once — no save button, as with "Language". Both also have a quick access in the header's "Display" menu; here
// they stand because "how does the app look" should be ONE place.
//
// The text size stands on TOP and applies to the whole app. On top because the app itself is the preview: under the design cards
// the bar slid away 54 px from under the pointer when switching. The control row therefore stands in `cb-text-fixed` (factor 1) —
// everything above has fixed height (the modal's header: 32 px button), everything that grows along stands below. The heading
// "Text size" does grow along like "Design" below it (otherwise two section headings of the same page were 10 and 12.3 px at
// "Very large"): it stands in a box of fixed height that already holds the largest step, aligned at the bottom — so it grows
// upward into the box, and the control row below stays on the same pixel at every step.

const DESIGN: { mode: ThemeMode; label: string; Icon: typeof SunIcon }[] = [
  { mode: "light", label: "Light", Icon: SunIcon },
  { mode: "dark", label: "Dark", Icon: MoonIcon },
  { mode: "system", label: "System", Icon: SystemIcon },
];

export function AppearanceSettings() {
  const t = useT();
  const mode = useThemeMode();
  const chatFont = useChatFont();

  return (
    <div>
      {/* ── Text size of the whole app ── */}
      <section data-set-text-size>
        {/* 26 px: the overline at "Very large" (10 px × 1.226 × 1.55 line height ≈ 19 px) plus its gap (6 px). */}
        <div className="flex h-[26px] flex-col justify-end" data-text-size-header>
          <Overline>{t("Text size")}</Overline>
        </div>
        <div className="cb-text-fixed text-[13px]">
          <div className="cb-kit-pane rounded-2xl px-2.5 py-2">
            <TextSizeSlider />
          </div>
        </div>
      </section>

      {/* ── Colour scheme ──
*/}
      <section className="mt-6">
        <Overline>{t("Theme")}</Overline>
        <div className="grid grid-cols-3 gap-2.5">
          {DESIGN.map(({ mode: m, label, Icon }) => (
            <ChoiceCard
              key={m}
              icon={<Icon size={17} />}
              title={t(label)}
              active={mode === m}
              onClick={() => setThemeMode(m)}
              // Measuring mark: a DOM probe in a real browser clicks the button through it. A mark that silently disappears with a
              // rebuild takes the statement away from the test stand.
              data={{ "data-design": m }}
            />
          ))}
        </div>
      </section>

      {/* ── Font of the chat (lib/chatFont.ts): each option shows its name IN its font. ── */}
      <section className="mt-6">
        <Overline>{t("Chat font")}</Overline>
        <div className="grid grid-cols-2 gap-2.5 @2xl/kit:grid-cols-4">
          {CHAT_FONTS.map((f) => (
            <ChoiceCard
              key={f.value}
              title={<span className="text-[15px]" style={{ fontFamily: f.family }}>{t(f.label)}</span>}
              active={chatFont === f.value}
              onClick={() => setChatFont(f.value)}
              data={{ "data-chat-font-choice": f.value }}
            />
          ))}
        </div>
      </section>

      {/* ── Accent colour — choice and calculation in AccentColorSection / lib/accent.ts ── */}
      <AccentColorSection />
    </div>
  );
}
