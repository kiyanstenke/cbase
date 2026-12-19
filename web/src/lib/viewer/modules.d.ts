// markdown-it-footnote ships no types (the plugin is a plain `(md) => void`).
declare module "markdown-it-footnote" {
  import type { PluginSimple } from "markdown-it";
  const footnote: PluginSimple;
  export default footnote;
}
