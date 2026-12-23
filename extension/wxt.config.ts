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
    permissions: ["storage", "alarms", "notifications"],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    action: { default_title: "G8Keeper" },
    // The knock shortcuts have no default key: the user picks one in the browser.
    commands: {
      _execute_action: { suggested_key: { default: "Alt+Shift+K" } },
      "knock-1": { description: "Knock on the 1st instance" },
      "knock-2": { description: "Knock on the 2nd instance" },
      "knock-3": { description: "Knock on the 3rd instance" },
    },
    ...(browser === "firefox" && {
      browser_specific_settings: {
        gecko: {
          id: "g8keeper@dnkreis",
          strict_min_version: "140.0",
          // Written by scripts/firefox-updates.mjs, attached to each extension release.
          update_url: "https://github.com/DNKreis/G8Keeper/releases/latest/download/firefox-updates.json",
          data_collection_permissions: { required: ["none"] },
        },
      },
    }),
  }),
});
