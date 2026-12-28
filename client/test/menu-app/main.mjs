// The menus of the desktop app in the real Electron: what its roles bring by themselves, and what client/menu.js puts in their place. Started by
// ../menu.test.mjs, which says where the profile and the answer go. No window, no Dock icon.
import { app, Menu } from "electron";
import fs from "node:fs";
import process from "node:process";
import { DE } from "../../i18n-de.js";
import { roleMenus } from "../../menu.js";

app.setPath("userData", process.env.CBASE_BENCH_DATA);
app.setName("cbase");
app.dock?.hide();
const read = (items) => items.map((i) => ({ label: i.label, role: i.role ?? null, type: i.type, keys: i.accelerator ?? i.getDefaultRoleAccelerator?.() ?? null, ...(i.submenu ? { items: read(i.submenu.items) } : {}) }));
app.whenReady().then(() => {
  const built = (menus) => read(Menu.buildFromTemplate(menus).items), ours = (say) => built(Object.values(roleMenus(say, app.name)));
  const own = built([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]);
  fs.writeFileSync(process.env.CBASE_BENCH_OUT, JSON.stringify({ languages: app.getPreferredSystemLanguages(), own, english: ours((t) => t), german: ours((t) => DE[t] ?? t) }));
  app.exit(0);
});
