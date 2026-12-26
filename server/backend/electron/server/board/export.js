// The board as ONE Markdown file, to take along (README.md, `GET …/board/export`): what is pinned, the tasks by status, the rest — each with
// its replies, without the trash. Outside the app nothing else says whose words they are and what a "yes" was said to, so the file does. Read by a person, so the words around the texts are translated; the texts stand as they were written.

import * as store from "../store.js";
import { T, clockText, getUiLang } from "../i18n.js";
import { HUMAN, STATUSES, effective, entryKey, inOrder } from "./rules.js";
import { lastReplies, nameOf, repliesThen } from "./view.js";

const NAME_MAX = 60;
const statusName = { open: () => T("Open##state"), in_progress: () => T("In progress##board"), blocked: () => T("Blocked##board"), done: () => T("Done##board") };
const heading = (s) => s.replace(/\s+/g, " ").trim();
const day = (at) => clockText(at, { withYear: true });
const quoted = (s) => s.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");

/** `ctx`: ./view.js readBoard. → `{ name, markdown }`. */
export function exportBoard(ctx) {
  const all = new Map(ctx.entries.map((e) => [e.id, e]));
  const who = (actor, name) => (actor === HUMAN ? T("Human##board") : heading(nameOf(actor, ctx, { name })));
  const title = heading(ctx.members.get(ctx.rootId)?.title || "") || T("Untitled");
  const live = inOrder(ctx.entries.filter((e) => !e.deletedAt), lastReplies(ctx));
  const refs = (list) => list.map((r) => `- ${r}`);

  const one = (e) => {
    const log = store.boardLog(e.id);
    // Not the author's words any more, or not yet: whose, by the name that chat had when it wrote them.
    const words = (row) => (row.wordsBy === row.author ? "" : T`the words are now those of ${who(row.wordsBy, log.findLast((x) => x.actor === row.wordsBy)?.actorName)}`);
    const every = store.boardReplies(e.id);
    const then = repliesThen(e.id, every);
    /** What a reply was given to, where that reads differently today. */
    const answered = (r) => {
      const asked = r.toVersion < e.textVersion ? store.boardWordingAt(e.id, r.toVersion) : null;
      return [
        ...(asked && (asked.title !== e.title || asked.text !== e.text) ? [`*${T("Answers an earlier wording:")}*`, quoted([asked.title, asked.text].filter(Boolean).join("\n\n"))] : []),
        ...(then.get(r.n) || []).flatMap((x) => [`*${T`Reply ${x.n} read then:`}*`, quoted(x.text)]),
      ];
    };
    const { assignee, waitsFor } = effective(e, ctx.members, all);
    const facts = [
      e.status ? statusName[e.status]() : "", assignee ? T`Assigned to: ${who(assignee)}` : "", waitsFor.length && e.status !== "done" ? T`Waits for: ${waitsFor.map(entryKey).join(", ")}` : "",
      e.tags.length ? T`Tags: ${e.tags.join(", ")}` : "", `${who(e.author, e.authorName)}, ${day(e.createdAt)}`, words(e),
    ].filter(Boolean).join(" · ");
    const replies = every.filter((r) => !r.deletedAt)
      .map((r) => [`**${[`${who(r.author, r.authorName)}, ${day(r.at)}`, r.changedAt ? T`changed ${day(r.changedAt)}` : "", words(r)].filter(Boolean).join(" · ")}**`, ...answered(r), r.text, ...(r.refs.length ? [refs(r.refs).join("\n")] : [])].join("\n\n"));
    return [`### ${entryKey(e.id)} · ${heading(e.title)}`, `*${facts}*`, e.text, refs(e.refs).join("\n"), ...replies].filter(Boolean).join("\n\n");
  };
  const part = (name, entries) => (entries.length ? [`## ${name}`, ...entries.map(one)] : []);
  const rest = live.filter((e) => !e.pinned);
  const markdown = [
    `# ${T`Board: ${title}`}`,
    ...part(T("Pinned##board"), live.filter((e) => e.pinned)),
    ...STATUSES.flatMap((s) => part(statusName[s](), rest.filter((e) => e.status === s))),
    ...part(T("Other entries##board"), rest.filter((e) => !e.status)),
  ].join("\n\n");
  const slug = [...title.toLocaleLowerCase(getUiLang()).replace(/[^\p{L}\p{N}]+/gu, "-")].slice(0, NAME_MAX).join("").replace(/^-+|-+$/g, "");
  return { name: `${["board", slug].filter(Boolean).join("-")}.md`, markdown: `${markdown}\n` };
}
