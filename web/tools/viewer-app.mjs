#!/usr/bin/env node
// Builds the file viewer for the iOS app (spec "Datei-Viewer" step 3): web/src/viewer-app/main.tsx with the web viewer's components,
// React, markdown-it, Shiki (a selection of languages, src/viewer-app/langs.ts), KaTeX and Mermaid, the Tailwind styles of the web
// app and the viewer's own — all in ONE self-contained HTML file. The app loads it from its bundle (no network, no sign-in in the
// web view); one file needs no module loading from file:// (which a web view refuses across files).
//
//   node web/tools/viewer-app.mjs [out]     default out: viewer.html in the app's Viewer folder (ignored by git, built before every
//                                           app build by mobile/*.command and the UI-test build)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] ?? path.join(web, "..", "mobile", "CbaseMobile", "Viewer", "viewer.html"));

const result = await esbuild.build({
  entryPoints: [path.join(web, "src", "viewer-app", "main.tsx")],
  bundle: true,
  write: false,
  outdir: path.join(web, ".viewer-app"),
  format: "iife",
  platform: "browser",
  target: ["safari17"],
  minify: true,
  jsx: "automatic",
  legalComments: "none",
  tsconfig: path.join(web, "tsconfig.json"),
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "shiki/langs": path.join(web, "src", "viewer-app", "langs.ts") },
  // KaTeX's fonts inline (woff2 is enough for WebKit); the older formats drop out.
  loader: { ".woff2": "dataurl", ".woff": "empty", ".ttf": "empty" },
  logLevel: "warning",
});
const js = result.outputFiles.find((f) => f.path.endsWith(".js"))?.text ?? "";
const bundledCss = result.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";

// The web app's Tailwind build (its design tokens and every utility the viewer's components use).
const globals = path.join(web, "src", "app", "globals.css");
const tw = await postcss([tailwind({ base: web })]).process(fs.readFileSync(globals, "utf8"), { from: globals });

const html = `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src cbase-file: data: blob: https: http:; font-src data:; frame-src 'self' about: data:; connect-src cbase-file:">
<style>${tw.css}
${bundledCss}
html, body { margin: 0; background: var(--color-panel); -webkit-text-size-adjust: 100%; }</style>
</head>
<body>
<div id="root"></div>
<script>${js.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`viewer: ${path.relative(process.cwd(), out)} (${(html.length / 1024 / 1024).toFixed(1)} MiB)`);
