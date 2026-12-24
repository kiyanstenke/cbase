"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { instanceTitle, type ProjectWithInstance } from "@/lib/services-status";
import { Group, Row } from "@/components/settings/SettingsKit";
import { Segments, Unread } from "@/components/CbKit";
import { useT } from "@/lib/i18n";
import { told } from "@/lib/told";
import { useRead } from "@/lib/useRead";

// Settings page "Browser": what can be set about the browser tab and the browser section of the chat bar — when an unwatched
// browser is paused (`GET/PUT /api/browser-background`), and in the cbase client the forwarded ports. What decides itself is not
// here: native or streamed (lib/browser-native.ts), the session profile per scope, the agent's always-headless browser.

/** `GET/PUT /api/browser-background`: after how many minutes without a viewer or agent the browser's pages are hidden; null = never. */
type BackgroundSetting = { minutes: number | null; choices: number[] };

/** What the client's ports bridge delivers — read-only here, stopping belongs to the ports pill. */
// `instance`: two instances can forward the same port — the row's key carries it.
type Forward = { port: number; localPort: number; connections: number; source?: "manual" | "browser"; instance?: string | null };
type ClientPorts = { list: () => Promise<Forward[]>; onChanged: (cb: (l: Forward[]) => void) => () => void };
const portsBridge = (): ClientPorts | null => {
  if (typeof window === "undefined") return null;
  return (window as unknown as { cbaseClient?: { ports?: ClientPorts } }).cbaseClient?.ports || null;
};

export function BrowserSettings() {
  const t = useT();
  // Measure only AFTER mount: during the SSR build there is no `window`, and a first render that already assumes the bridge would be
  // a hydration mismatch (the same rule as in BrowserPane).
  // `null` means "not measured yet", not "no bridge" — empty is not unknown, and on the first render (also the SSR build's) the two
  // are not the same.
  const [inClient, setInClient] = useState<boolean | null>(null);
  const forwardsRead = useRead<Forward[]>(inClient ? "ports" : null, () => portsBridge()!.list());
  const { value: forwards, change: setForwards } = forwardsRead;
  // The projects (`GET /api/projects`) only to name the instance of a forward: which copy stands behind localhost:3195 was shown by
  // no view. Fetched only once a forward carries an instance; without an answer the raw id stays in the tooltip — never a guessed name.
  const [projects, setProjects] = useState<ProjectWithInstance[] | null>(null);
  const backgroundRead = useRead("background", () => api<BackgroundSetting>("/api/browser-background"));
  const { value: background, change: setBackground } = backgroundRead;
  const [backgroundErr, setBackgroundErr] = useState("");

  const chooseBackground = (key: string) => {
    if (!background) return;
    const minutes = key === "never" ? null : Number(key);
    if (minutes === background.minutes || (minutes !== null && !background.choices.includes(minutes))) return;
    const before = background;
    setBackground({ ...background, minutes }); // at once; a refusal puts the old value back
    setBackgroundErr("");
    void told(async () => {
      const r = await api<{ ok: boolean; minutes: number | null }>("/api/browser-background", { method: "PUT", body: JSON.stringify({ minutes }) });
      setBackground((b) => ({ ...b, minutes: r.minutes }));
    }, (msg) => { setBackground(before); setBackgroundErr(msg); })();
  };

  useEffect(() => {
    const b = portsBridge();
    setInClient(b !== null);
    if (!b) return;
    return b.onChanged(setForwards);
  }, [setForwards]);

  const withInstance = !!forwards?.some((f) => f.instance);
  useEffect(() => {
    if (!withInstance || projects) return;
    let alive = true;
    api<ProjectWithInstance[]>("/api/projects")
      .then((l) => { if (alive && Array.isArray(l)) setProjects(l); })
      .catch(() => {});
    return () => { alive = false; };
  }, [withInstance, projects]);

  return (
    <div>
      <Group>
        <Row
          title={t("Into the background when unwatched")}
          hint={backgroundErr ? t("The setting could not be loaded or saved: {msg}", { msg: backgroundErr }) : undefined}
          info={t("Pages nobody looks at are paused after this time and continue as soon as you or an agent look again.")}
        >
          {background && (
            <Segments
              label={t("Into the background when unwatched")}
              value={background.minutes === null ? "never" : String(background.minutes)}
              onChange={chooseBackground}
              items={[
                { key: "never", label: t("Never") },
                ...background.choices.map((m) => ({ key: String(m), label: m >= 60 && m % 60 === 0 ? t("{n} h", { n: m / 60 }) : t("{n} min", { n: m }) })),
              ]}
            />
          )}
        </Row>
        <Unread of={backgroundRead} name="browser-background" className="px-3.5" />

        {/* `wide`: the list of bound ports needs the full width — at the right of the text it would stand in a column as narrow as the
            text is tall. */}
        {inClient && <Row
          wide
          title={t("Automatic port forwarding")}
          info={t("Ports a page needs from the server open on this device by themselves. If a port is taken here, the client asks first.")}
        >
          {forwards === null ? <Unread of={forwardsRead} name="ports" className="px-0" /> : !forwards.length ? (
            <div className="text-[12px] text-dim">{t("No forwarding active yet.")}</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {forwards.map((f) => {
                // The tooltip names the instance (project or "project · copy") — the capsule stays short.
                const inst = f.instance ? (instanceTitle(f.instance, projects, null, t) ?? f.instance) : null;
                const title = [inst ? t("Instance: {instance}", { instance: inst }) : "", f.connections > 0 ? t("{n} open connection(s)", { n: f.connections }) : ""]
                  .filter(Boolean).join(" · ");
                return (
                  <span
                    key={`${f.instance ?? ""}:${f.port}`}
                    className="flex items-center gap-1.5 rounded-full border border-edge px-2.5 py-1 text-[11.5px]"
                    title={title || undefined}
                    data-fwd-instance={f.instance ?? undefined}
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />
                    <span className="font-mono">localhost:{f.localPort}</span>
                    <span className="text-dim">← :{f.port}</span>
                    {f.source === "browser" && (
                      <span className="text-[10px] font-medium text-accent" title={t("Forwarded automatically by the browser")}>
                        {t("Browser")}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          )}
        </Row>}
      </Group>
    </div>
  );
}
