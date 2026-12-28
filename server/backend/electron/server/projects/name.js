// The name of a project, the same where it is made (projectbox/setup/sources.js, workspaces/routes.js) and where it gets another one (routes.js).
import { T } from "../i18n.js";

/** Something to see: a name of blanks, direction marks, zero-width characters and the like alone is none. */
const SEEN = /[^\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Z}\u2800]/u;

/** → `{ name }`, trimmed, or `{ code, error }`. */
export function projectName(raw) {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!SEEN.test(name)) return { code: "NAME_MISSING", error: T("Name required") };
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return { code: "NAME_MISSING", error: T("The name contains a control character.") };
  return { name };
}
