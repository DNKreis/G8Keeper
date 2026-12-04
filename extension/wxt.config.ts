import { defineConfig } from "wxt";

/**
 * One source, two builds: `wxt build` (Chrome, service worker) and
 * `wxt build -b firefox` (Firefox, background script). WXT adapts the
 * manifest to each browser.
 *
 * No host permission is granted at install time: each instance asks for
 * access to its G8Keeper's and its probe's hosts when it is saved
 * (`optional_host_permissions`).
 */
export default defineConfig({
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: "G8Keeper",
    description: "Plays the G8Keeper knock sequence and watches access to protected resources.",
    permissions: ["storage", "alarms"],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    action: { default_title: "G8Keeper" },
    ...(browser === "firefox" && {
      browser_specific_settings: {
        gecko: {
          id: "g8keeper@dnkreis",
          strict_min_version: "140.0",
          data_collection_permissions: { required: ["none"] },
        },
      },
    }),
  }),
});
