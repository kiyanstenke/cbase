// Who signed a package, asked by a program that is no starter: the desktop app, before the first starter lies here. Every later package is checked by
// the starter itself (native/darwin/starter/Native.swift signedByUs); the rule is the same one, word for word in the requirement.
//
// NOT ASKED YET: whether Apple has notarised the package. As long as no notarised one exists nobody could be told apart by it. Once there is one, the question goes into the
// requirement here and in Native.swift alike (`and notarized`, or `spctl --assess --type execute`), together with the change that notarises the package.
import { execFile } from "node:child_process";

const CODESIGN = "/usr/bin/codesign";
const PACKAGE_ID = "dev.cbase.machine";

/** → { code, said }: codesign says everything on stderr. */
const codesign = (program, args) => new Promise((resolve) => {
  execFile(program, args, { timeout: 5 * 60_000, killSignal: "SIGKILL", env: { LC_ALL: "C" } }, (error, _out, said) => resolve({ code: error ? 1 : 0, said: String(said) }));
});

/** The team that signed `app`, or null: not signed, signed by hand, or by Apple itself. */
export async function teamOf(app, program = CODESIGN) {
  const { code, said } = await codesign(program, ["-dvv", app]);
  return code === 0 ? /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(said)?.[1] ?? null : null;
}

/** Is `app` cbase Machine, whole down to its last nested part, and signed by the team that signed `like`? Without a team there nothing counts as the same. */
export async function signedLike(app, like, program = CODESIGN) {
  const team = await teamOf(like, program);
  if (!team) return false;
  const rule = `=identifier "${PACKAGE_ID}" and anchor apple generic and certificate leaf[subject.OU] = "${team}"`;
  return (await codesign(program, ["--verify", "--deep", "--strict=all", "--all-architectures", "-R", rule, app])).code === 0;
}
