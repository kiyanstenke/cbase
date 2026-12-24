// The arguments of a tool call, checked against the tool's own schema before the handler sees them (cbase-mcp.js tools/call). The
// schemas say `additionalProperties: false`, but no client checks that: a field the schema does not know ("timeoutMs" for
// timeout_ms) or a value of the wrong type ("true" for a switch) was dropped without a word, and the tool did something else than
// asked. `checkArguments` returns the arguments the handler gets, or every problem at once in one text for the model.
//
//   converted   what is unambiguous: "true"/"false" for a switch, "900000" for an integer, a number for a text, a list or an object sent
//               as its JSON text.
//   dropped     `null` and an empty placeholder ("", {}, [], or an object of such) at an optional field it does not fit, or under a name
//               the schema does not know — weaker models fill every field they can think of. An empty TEXT stays: at many fields "" clears the value.
//   refused     everything else: unknown fields, other types, a value outside an enumeration, a missing required field.
// Bounds (minimum, maximum, maxLength, maxItems, pattern) are not held here: the server clamps them or answers with its own sentence.
//
// `alsoReads` of a tool declares fields it still accepts but does not offer: aliases (`insteadOf` names the field they stand for), a field
// of another depth, a wider type, a former field without effect that a resumed session still sends. They stand neither in tools/list nor in the text of a refusal. `uncheckedArguments: true` exempts a tool whose input is not written by a
// model against a schema of cbase (the CLI's permission prompt, the object of a workflow agent's own schema).
//
// `readAsSent: [field, …]` names fields whose value a reader takes from the call AS SENT (the block in the history: the task bar of web and
// iOS, the attachments after a compaction), not from the handler. Inside them nothing is converted: the answer said "ok", and the reader
// found a text where it looks for a list. They must come in the type of the schema.
//
// A leaf without imports. Guard: server/backend/test/mcp-arguments.test.js — also that every field a handler reads is declared.

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const empty = (v) => v === null || v === undefined || (typeof v === "string" ? !v.trim() : typeof v === "object" && Object.values(v).every(empty));
const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "a list" : typeof v === "object" ? "an object" : typeof v === "string" ? `the text ${JSON.stringify(v.length > 60 ? `${v.slice(0, 60)}…` : v)}` : `the ${typeof v} ${v}`);
const EXPECTED = { string: "a text", integer: "a whole number", number: "a number", boolean: "true or false", array: "a list", object: "an object" };

// The value in the wanted type, converted where that is unambiguous; `undefined` = it does not fit.
function inType(value, type) {
  const text = typeof value === "string" ? value.trim() : null;
  if (type === "string") return typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
  if (type === "boolean") return typeof value === "boolean" ? value : /^(true|false)$/i.test(text ?? "") ? text.toLowerCase() === "true" : undefined;
  if (type === "integer") return Number.isInteger(value) ? value : /^-?\d{1,15}$/.test(text ?? "") ? Number(text) : undefined;
  if (type === "number") return typeof value === "number" ? value : /^-?\d{1,15}(\.\d+)?$/.test(text ?? "") ? Number(text) : undefined;
  const fits = type === "array" ? Array.isArray : isObject;
  if (fits(value)) return value;
  if (!(text ?? "").startsWith(type === "array" ? "[" : "{")) return undefined;
  try { const parsed = JSON.parse(text); return fits(parsed) ? parsed : undefined; } catch { return undefined; }
}

// "timeoutMs" → timeout_ms: the same name written differently.
const loose = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

function fit(value, schema, path, problems, asSent = false) {
  const forms = schema?.anyOf || schema?.oneOf;
  if (forms) {
    const tries = forms.map((form) => { const found = []; return { value: fit(value, form, path, found, asSent), found }; });
    const hit = tries.find((t) => !t.found.length);
    if (hit) return hit.value;
    problems.push(`${path} must be ${forms.map((f) => EXPECTED[f.type] || "another value").join(" or ")}, not ${typeOf(value)}`);
    return undefined;
  }
  if (!schema?.type) return value; // free: whatever the model sends
  const converted = inType(value, schema.type);
  const v = asSent && converted !== value ? undefined : converted;
  if (v === undefined) { problems.push(`${path} must be ${EXPECTED[schema.type]}, not ${typeOf(value)}`); return undefined; }
  if (schema.enum && !schema.enum.includes(v)) problems.push(`${path} must be one of ${schema.enum.join(", ")}, not ${JSON.stringify(v)}`);
  if (schema.type === "array") return schema.items ? v.map((x, i) => fit(x, schema.items, `${path}[${i}]`, problems, asSent)) : v;
  if (schema.type === "object") return fitObject(v, schema, path, problems, { asSent });
  return v;
}

function fitObject(object, schema, path, problems, { alsoReads = {}, readAsSent = [], asSent = false } = {}) {
  const fields = { ...schema.properties, ...alsoReads };
  const at = (name) => (path ? `${path}.${name}` : name);
  const required = schema.required || [];
  const out = {};
  for (const [name, value] of Object.entries(object)) {
    if (Object.hasOwn(fields, name)) {
      const free = !fields[name].type && !fields[name].anyOf;
      if (value === undefined || (value === null && !free)) continue; // not given
      const found = [];
      const v = fit(value, fields[name], at(name), found, asSent || readAsSent.includes(name));
      if (found.length && !required.includes(name) && empty(value)) continue; // an empty placeholder
      problems.push(...found);
      out[name] = v;
    } else if (schema.additionalProperties === false) {
      if (empty(value)) continue; // says nothing, under whatever name
      const near = Object.keys(schema.properties || {}).find((k) => loose(k) === loose(name));
      problems.push(`unknown field ${at(name)}${near ? ` — did you mean ${near}?` : path ? ` — allowed are ${Object.keys(schema.properties || {}).join(", ")}` : ""}`);
    } else {
      out[name] = isObject(schema.additionalProperties) ? fit(value, schema.additionalProperties, at(name), problems, asSent) : value;
    }
  }
  const given = new Set(Object.keys(out).flatMap((name) => [name, fields[name]?.insteadOf]));
  for (const name of required) if (!given.has(name)) problems.push(`${at(name)} is missing (required)`);
  return out;
}

/** → `{ args }` for the handler, or `{ error }`: the text for the model. `schema` = the EVALUATED inputSchema of the tool. */
export function checkArguments(tool, schema, input) {
  if (tool.uncheckedArguments) return { args: input };
  const problems = [];
  const args = fitObject(isObject(input) ? input : {}, schema || {}, "", problems, tool);
  if (!isObject(input)) problems.unshift(`the arguments must be an object, not ${typeOf(input)}`);
  if (!problems.length) return { args };
  const names = Object.keys(schema?.properties || {});
  const required = schema?.required || [];
  const list = names.length ? `Fields of ${tool.name}: ${names.map((n) => (required.includes(n) ? `${n} (required)` : n)).join(", ")}.` : `${tool.name} takes no fields.`;
  return { error: `${tool.name} was not run — its arguments do not match its schema:\n${[...new Set(problems)].map((p) => `- ${p}`).join("\n")}\n${list}` };
}
