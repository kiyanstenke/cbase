"use client";

// Instance choice of a Coding chat: ONE component for both places on the stage. `hero` sits in the strip under the empty chat's
// field (next to the project choice, picks the default for the next chat); `line` sits in the line under the field, before the
// context window (switches the open chat from its next turn). State and computation live in chat/chatInstance.ts; this file is only the form: kit `Menu`
// (sheet `cb-pop` on the body, click catcher via document mousedown), entries as a CHOICE with a check mark. Without options (no
// converted project, field not read yet) there is no button. In every converted project it is shown, with `main` (the main
// instance) alone and selected when there is no ready copy, and under a separator "Create copy …": the way into the project's
// "Instances" tab, where the dialog opens with the chat's instance as base (`onCopyCreate`, chat/chatInstance.ts → lib/project-jump.ts).
//
// Below that the connected machines (`place`, components/machines/chatPlace.tsx), in every chat that may move, also without a converted project or
// without any: then "Server" stands above them. One that cannot be chosen now stays in the list, greyed, with why, and with the way to change that
// where there is one here. While the chat works on a machine no instance is marked; choosing one leads back to the server.
import { Menu, MenuEntry, MenuSeparator } from "@/components/CbKit";
import { CaretDown } from "@/components/chat/ChatIcons";
import { AwayEntries } from "@/components/machines/ChatAway";
import type { ChatPlace } from "@/components/machines/chatPlace";
import { MachineIcon } from "@/components/machines/parts";
import { instanceTitle } from "@/components/projects/InstanceDialogs";
import { MAIN, type InstanceOption } from "@/lib/instances-tree";
import { situationText, type PlaceRow } from "@/lib/machines";
import { openSettings } from "@/lib/settings-jump";

type Translator = (key: string, params?: Record<string, string | number>) => string;

const InstanceIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3 3 7.5l9 4.5 9-4.5L12 3Z" />
    <path d="m3 12 9 4.5 9-4.5" />
    <path d="m3 16.5 9 4.5 9-4.5" />
  </svg>
);

/** Two offset boxes with a plus: "Create copy" (the copy tile of the "Instances" tab plus a plus). Local because the kit of the
 *  project pages (projects/ProjectForm.tsx) is being moved. */
const PlusCopyIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="8" y="8" width="12" height="12" rx="2.5" />
    <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" />
    <path d="M14 11.5v5M11.5 14h5" />
  </svg>
);

/** State of a selectable instance as a word: only the three of `LIVE_INSTANCE`; "ready" is not shown (the normal case). */
function stateWord(state: string, t: Translator): string {
  if (state === "start") return t("starting");
  if (state === "stopped") return t("stopped");
  return "";
}

export function ChatInstanceChoice({ t, location, options, active, onPick, onCopyCreate, preamble, place }: {
  t: Translator;
  location: "hero" | "line";
  options: InstanceOption[];
  /** Name of the current instance (`main` or `copy-<name>`). */
  active: string;
  onPick: (name: string) => void;
  /** "Create copy …": into the project's "Instances" tab, with the current instance as base. */
  onCopyCreate: () => void;
  /** In the line without project focus: the project name in front, since no other label names the project. */
  preamble?: string;
  place: ChatPlace;
}) {
  const { on, rows } = place;
  // It is to begin on a machine and has not: no instance is its place, and choosing one makes it that.
  const elsewhere = place.moving?.copy.begins === true;
  if (!options.length && !rows.length && !on) return null;
  const title = on ? on.machine?.name ?? on.own?.name ?? (on.known ? t("Unknown machine") : t("Machine")) : options.length ? instanceTitle(active, t) : t("Server");
  const servers = options.length ? options.map((o) => ({ name: o.name, label: instanceTitle(o.name, t), word: stateWord(o.state, t) })) : [{ name: MAIN, label: t("Server"), word: "" }];
  const kind = location === "hero"
    ? "flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-dim transition-colors hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg"
    : "flex min-w-0 max-w-[min(220px,100%)] items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-medium text-dim transition-colors hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg";
  return (
    <Menu
      label={rows.length || on ? t("Where this chat works · {place}", { place: title }) : t("Choose instance · {instance}", { instance: title })}
      width={rows.length || on ? 288 : 240}
      alignment="left"
      shrinks={location === "line"}
      button={{
        content: (
          <>
            <span className="shrink-0">{on ? <MachineIcon size={13} /> : <InstanceIcon />}</span>
            {/* One line high, its LAST line shown: where both do not fit the place wraps below and the project is gone as a whole, instead of a
                letter of each. The place is what this button is for. */}
            <span className="flex h-[1lh] min-w-0 flex-wrap content-end overflow-hidden">
              {preamble && <span className="max-w-[120px] truncate whitespace-pre" data-chat-instance-project>{`${preamble} · `}</span>}
              <span className="max-w-full truncate" data-chat-instance-place>{title}</span>
            </span>
            <span className="shrink-0"><CaretDown /></span>
          </>
        ),
        className: kind,
        data: { "data-chat-instance": location },
      }}
    >
      {servers.map((o) => (
        <MenuEntry
          key={o.name}
          label={o.label}
          selected={!on && !elsewhere && o.name === active}
          right={o.word ? <span className="shrink-0 text-[11px] text-dim">{o.word}</span> : undefined}
          data={{ "data-chat-instance-choice": o.name }}
          onClick={() => { if (on) place.back(options.length ? o.name : undefined);
            else if (elsewhere) void place.giveUp().then(() => { if (o.name !== active) onPick(o.name); });
            else if (o.name !== active) onPick(o.name); }}
        />
      ))}
      {options.length > 0 && (
        <>
          <MenuSeparator />
          <MenuEntry
            label={t("Create copy …")}
            right={<span className="shrink-0 text-dim"><PlusCopyIcon /></span>}
            data={{ "data-chat-instance-create": location }}
            onClick={onCopyCreate}
          />
        </>
      )}
      {rows.length > 0 && <MenuSeparator />}
      {rows.length > 0 && <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-dim">{t("Your machines")}</div>}
      {rows.map((r) => <MachineEntry key={r.id} r={r} t={t} place={place} />)}
      <AwayEntries away={place.away} />
      {place.came && (
        <>
          <MenuSeparator />
          <MenuEntry label={t("Bring in what came back …")} onClick={place.bring} data={{ "data-machine-bring-open": "" }} />
        </>
      )}
    </Menu>
  );
}

/** A machine that can be chosen, or what stands against it. What can be done about that from here is an entry of its own below it. */
function MachineEntry({ r, t, place }: { r: PlaceRow; t: Translator; place: ChatPlace }) {
  const why = situationText(r, place.scope, t);
  const chosen = place.on?.machine?.id === r.id;
  return (
    <>
      <MenuEntry label={r.name} selected={chosen} disabled={!chosen && r.situation !== "ready"} hint={why || undefined} data={{ "data-chat-machine": r.id, "data-chat-machine-situation": r.situation }}
        onClick={() => { if (!chosen) place.to(r.id); }} />
      {r.situation === "forbidden" && <MenuEntry label={t("Allow on {name} …", { name: r.name })} onClick={() => place.allow(r.id)} data={{ "data-chat-machine-allow": r.id }} />}
      {r.situation === "stopped" && <MenuEntry label={t("Start again …")} onClick={() => openSettings(`machines:${r.id}`)} data={{ "data-chat-machine-start": r.id }} />}
    </>
  );
}
