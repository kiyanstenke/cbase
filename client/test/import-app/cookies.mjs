// What the bench of import-electron.test.mjs puts into the profiles: cookies as client/import/profile.js reads them out of another browser, and what lies there before.
export const AT = Math.floor(Date.now() / 1000), DAY = 86_400;
const cookie = (name, more = {}) => ({ name, value: `placeholder-${name}`, domain: ".shop.example", path: "/", expires: AT + 30 * DAY, httpOnly: true, secure: true, sameSite: "Lax", priority: "Medium", sourceScheme: "Secure", sourcePort: 443, ...more });
export const COOKIES = [
  cookie("sid"), cookie("host", { domain: "www.shop.example", httpOnly: false, sameSite: undefined }), cookie("__Host-x", { domain: "shop.example", sameSite: "Strict" }),
  cookie("deep", { domain: "a.deep.shop.example", path: "/cart", sameSite: "None", expires: AT + 7 * DAY }),
  cookie("framed", { domain: "widget.example.net", partitionKey: { topLevelSite: "https://shop.example", hasCrossSiteAncestor: true } }), // Electron has no place for it
  cookie("bad", { domain: "www.shop.example", secure: false, sameSite: "None" }), // and Chromium refuses this one
];
const former = (url, name, more = {}) => ({ url, name, value: "placeholder", expirationDate: AT + DAY, ...more });
export const OTHERS = [former("https://shop.example/", "former", { domain: "shop.example" }), former("https://login.shop.example/", "former-host"), former("https://example.org/", "other"), former("https://myshop.example/", "alike")];
