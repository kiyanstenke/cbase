"use client";

// Another name for a project (the menu of its row in `ProjectsPane.tsx`). Only the name changes: its folder, its containers and what runs in them keep
// theirs, and the form says so. The new name reaches every window as an event (lib/project-renamed.ts), this one included.
import { useState } from "react";
import { Hint, Modal, ModalTitle, field, ghost, primary } from "@/components/CbKit";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { ProjectRenamed } from "@/lib/project-renamed";

/** The server refuses more (projects/routes.js PROJECT_NAME_MAX). */
export const PROJECT_NAME_MAX = 120;

export function ProjectRename({ project, onClose, onRenamed }: { project: { id: string; name: string }; onClose: () => void; onRenamed: (r: ProjectRenamed) => void }) {
  const t = useT();
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = name.trim(), long = [...next].length > PROJECT_NAME_MAX;
  const ready = !!next && !long && next !== project.name && !busy;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: next }) });
      onRenamed({ projectId: project.id, name: next });
      onClose();
    } catch (err) {
      setError(String((err as Error).message || err));
      setBusy(false);
    }
  }
  return (
    <Modal onClose={onClose} width={400} label={t("Rename project")}>
      <ModalTitle>{t("Rename project")}</ModalTitle>
      <form onSubmit={save} data-project-rename-form>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          aria-label={t("Project name")}
          className={`${field} mt-3 w-full`}
          data-project-rename-name
        />
        <p className="mt-2 text-[12px] leading-relaxed text-dim" data-project-rename-note>
          {long ? t("At most {n} characters.", { n: PROJECT_NAME_MAX }) : t("The folder of the project keeps its name.")}
        </p>
        {error && <div className="mt-2"><Hint tone="danger">{t("Error: {msg}", { msg: error })}</Hint></div>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={ghost}>{t("Cancel")}</button>
          <button type="submit" disabled={!ready} className={`${primary} disabled:opacity-40`} data-project-rename-save>{t("Save")}</button>
        </div>
      </form>
    </Modal>
  );
}
