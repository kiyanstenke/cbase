"use client";

import { useCallback, useEffect, useState } from "react";
import { ghostSm, Toggle } from "@/components/CbKit";
import { Group, Row } from "@/components/settings/SettingsKit";
import { useT } from "@/lib/i18n";
import {
  loadNotify, loadPushDevices, saveNotify, testPush,
  type NotifyKind, type PushDevice, type PushInfo,
} from "@/lib/notify";

// Settings page "Notifications": the global defaults per kind — and the device status. The second part is not an
// extra: without it a silent push cannot be told from a disabled one, because the APNs response only landed in the
// gateway's console.error.
//
// Installation-wide, not per workspace: the devices that get delivered to are too.

function time(ms: number, locale: string) {
  if (!ms) return "";
  return new Date(ms).toLocaleString(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function DeviceRow({ g, t, locale }: { g: PushDevice; t: (s: string) => string; locale: string }) {
  const ok = g.lastStatus === 200;
  const never = !g.lastPushAt;
  return (
    <Row
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${never ? "bg-dim/50" : ok ? "bg-ok" : "bg-danger"}`} aria-hidden />
          <span className="truncate">{t("iPhone")} <span className="text-dim">· {g.environment}</span></span>
        </span>
      }
      hint={
        never
          ? t("No notification delivered yet.")
          : ok
            ? `${t("last delivered")} · ${time(g.lastPushAt, locale)}`
            : `${g.lastReason || `HTTP ${g.lastStatus}`} · ${time(g.lastPushAt, locale)}`
      }
    />
  );
}

export function NotificationSettings() {
  const t = useT();
  const locale = typeof navigator !== "undefined" ? navigator.language : "en";
  const [kinds, setKinds] = useState<NotifyKind[] | null>(null);
  const [push, setPush] = useState<PushInfo | null>(null);
  const [error, setError] = useState("");
  const [probe, setProbe] = useState("");
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    try { setKinds((await loadNotify()).kinds); setError(""); }
    catch (e) { setError(String((e as Error).message || e)); }
    setPush(await loadPushDevices());
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (kind: NotifyKind) => {
    const next = kinds!.map((a) => (a.key === kind.key ? { ...a, value: !a.value } : a));
    setKinds(next);                                   // visible immediately, like the color scheme
    try { await saveNotify({ [kind.key]: !kind.value }); }
    catch (e) { setError(String((e as Error).message || e)); void load(); }
  };

  const sendProbe = async () => {
    setRunning(true); setProbe("");
    let r: Awaited<ReturnType<typeof testPush>>;
    try { r = await testPush(); } catch (e) { setProbe(t("The gateway did not accept the test: {msg}", { msg: (e as Error).message })); return; }
    finally { setRunning(false); }
    if (r.reason === "no-devices" || !r.devices.length) { setProbe(t("No device registered — sign in from the iPhone app.")); return; }
    setProbe(r.devices.map((d) => `${d.environment}: ${d.ok ? t("delivered") : (d.reason || `HTTP ${d.status}`)}`).join(" · "));
    void load();
  };

  const chatKinds = (kinds || []).filter((a) => a.chat);
  const restKinds = (kinds || []).filter((a) => !a.chat);

  return (
    <div>
      {error && <p className="mb-3 text-[13px] text-danger">{error}</p>}

      <Group
        title={t("From a chat")}
        hint={t("Each chat can override this.")}
      >
        {chatKinds.map((a) => (
          // a.label and a.hint come TRANSLATED from the server (notify.js) — they also appear on the lock screen, and
          // two sources would inevitably drift apart. No t(). The hint is the tooltip: the names speak for themselves.
          <Row key={a.key} title={<span title={a.hint}>{a.label}</span>}>
            <Toggle on={a.value} onClick={() => void toggle(a)} title={a.label} />
          </Row>
        ))}
      </Group>

      <Group title={t("Without a chat")}>
        {restKinds.map((a) => (
          <Row key={a.key} title={<span title={a.hint}>{a.label}</span>}>
            <Toggle on={a.value} onClick={() => void toggle(a)} title={a.label} />
          </Row>
        ))}
      </Group>

      {push && (
        <>
          <Group title={t("Devices")}>
            {push.devices.length === 0 ? (
              <p className="px-3.5 py-3 text-[12.5px] leading-relaxed text-dim">
                {t("No iPhone yet. Sign in to the app and allow notifications.")}
              </p>
            ) : push.devices.map((g) => (
              <DeviceRow key={g.installationId} g={g} t={t} locale={locale} />
            ))}
            <Row title={t("Test notification")} hint={probe || undefined}>
              <button type="button" onClick={() => void sendProbe()} disabled={running} className={`${ghostSm} disabled:opacity-50`}>
                {running ? t("Sending…") : t("Send")}
              </button>
            </Row>
          </Group>
          {!push.sandbox && !push.production && (
            <p className="mt-2 text-[12px] text-danger">{t("Push is not set up on the server.")}</p>
          )}
        </>
      )}
    </div>
  );
}
