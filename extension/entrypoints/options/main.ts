import "../../assets/common.css";
import "./style.css";
import { browser } from "wxt/browser";
import { isPaletteColor, normalizeHex, PALETTE } from "../../lib/colors";
import { h, mount } from "../../lib/dom";
import { releaseUnusedOrigins } from "../../lib/permissions";
import { getSettings, saveSettings, send } from "../../lib/state";
import { exportConfig, importConfig, type ImportResult, mergeInstances } from "../../lib/transfer";
import type { Instance, Settings } from "../../lib/types";
import { type InstanceField, normalizeBaseUrl, originPatterns, parsePaths, validateInstance } from "../../lib/validation";
import { changePassword, createVault, hasVault, isUnlocked, lock, MIN_PASSWORD_LENGTH, readVault, resetVault, unlock, writeVault } from "../../lib/vault";

const app = document.getElementById("app") as HTMLElement;

let instances: Instance[] = [];
let settings: Settings;
/** Instance being edited (`isNew`: not saved yet). */
let editing: { instance: Instance; isNew: boolean } | null = null;

// Using the page postpones the automatic lock (at most once every 30 s).
let lastActivity = 0;
for (const type of ["click", "keydown"]) {
  document.addEventListener(type, () => {
    if (Date.now() - lastActivity < 30_000) return;
    lastActivity = Date.now();
    send({ type: "activity" });
  });
}

// Locked from the popup or automatically: the page follows.
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes["vaultKey"] && changes["vaultKey"].newValue === undefined) void render();
});

function header(unlocked: boolean): HTMLElement {
  return h(
    "header",
    {},
    h("img", { class: "logo", src: "/icon/128.png", width: 32, height: 32, alt: "" }),
    h("h1", {}, "G8Keeper — Options"),
    unlocked &&
      h("button", { onclick: async () => { await lock(); send({ type: "lock" }); } }, "🔒 Lock"),
  );
}

let fieldCount = 0;

function field(label: string, input: HTMLElement, hint?: string, error?: string, full = false): HTMLElement {
  const id = `field-${++fieldCount}`;
  const text = [label, hint && h("span", { class: "hint" }, ` — ${hint}`)];
  // A group (colour picker) takes its name from the label; an input is tied to it.
  const group = input instanceof HTMLDivElement;
  if (group) {
    input.setAttribute("role", "group");
    input.setAttribute("aria-labelledby", id);
  } else {
    input.id = id;
  }
  if (error) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", `${id}-error`);
  }
  return h(
    "div",
    { class: full ? "full" : undefined },
    group ? h("div", { id, class: "label" }, ...text) : h("label", { htmlFor: id }, ...text),
    input,
    error && h("div", { id: `${id}-error`, class: "error" }, error),
  );
}

// ——— First run / unlock ———

function renderCreate(): void {
  const pass = h("input", { type: "password", autocomplete: "new-password", required: true, minLength: MIN_PASSWORD_LENGTH });
  const confirm = h("input", { type: "password", autocomplete: "new-password", required: true });
  const error = h("div", { class: "error", role: "alert" });
  const button = h("button", { class: "primary", type: "submit" }, "Create");
  mount(
    app,
    header(false),
    h(
      "form",
      {
        class: "card narrow stack",
        style: "padding: 1.25rem",
        onsubmit: async (event: Event) => {
          event.preventDefault();
          error.textContent = "";
          if (pass.value !== confirm.value) {
            error.textContent = "The two passwords differ.";
            return;
          }
          button.disabled = true;
          try {
            await createVault(pass.value);
            send({ type: "unlocked" });
            await render();
          } catch (e) {
            error.textContent = (e as Error).message;
            button.disabled = false;
          }
        },
      },
      h("h2", {}, "Master password"),
      h(
        "p",
        { class: "muted" },
        "It encrypts the configuration (including the sequences' secret segments). It is stored nowhere: if it is lost, so is the configuration.",
      ),
      field("Password", pass, `at least ${MIN_PASSWORD_LENGTH} characters`),
      field("Confirm", confirm),
      error,
      button,
    ),
  );
  pass.focus();
}

function renderLocked(): void {
  const pass = h("input", { type: "password", autocomplete: "current-password", required: true });
  const error = h("div", { class: "error", role: "alert" });
  const button = h("button", { class: "primary", type: "submit" }, "Unlock");
  mount(
    app,
    header(false),
    h(
      "form",
      {
        class: "card narrow stack",
        style: "padding: 1.25rem",
        onsubmit: async (event: Event) => {
          event.preventDefault();
          button.disabled = true;
          error.textContent = "";
          if (await unlock(pass.value)) {
            send({ type: "unlocked" });
            await render();
            return;
          }
          error.textContent = "Wrong password.";
          button.disabled = false;
          pass.select();
        },
      },
      h("h2", {}, "Configuration locked"),
      field("Password", pass),
      error,
      button,
      h("p", { class: "hint" }, "Forgot the password? ", h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); void reset(); } }, "Reset everything")),
    ),
  );
  pass.focus();
}

async function reset(): Promise<void> {
  if (!confirm("Erase every instance and the password? This cannot be undone.")) return;
  await resetVault();
  await releaseUnusedOrigins([]);
  send({ type: "lock" });
  editing = null;
  await render();
}

// ——— Instances ———

function newInstance(): Instance {
  return {
    id: crypto.randomUUID(),
    name: "",
    color: PALETTE[instances.length % PALETTE.length]?.hex ?? "#2563eb",
    baseUrl: "",
    paths: [],
    delayMs: 500,
    probeUrl: "",
  };
}

async function saveInstances(next: Instance[]): Promise<void> {
  await writeVault({ instances: next });
  instances = next;
  exportButton.disabled = instances.length === 0;
  await releaseUnusedOrigins(instances);
  send({ type: "instancesChanged" });
}

async function removeInstance(instance: Instance): Promise<void> {
  if (!confirm(`Delete the "${instance.name}" instance?`)) return;
  await saveInstances(instances.filter((i) => i.id !== instance.id));
  drawInstances();
}

function instanceList(): HTMLElement {
  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Instances"),
    instances.length === 0 && h("p", { class: "muted" }, "No instance yet."),
    ...instances.map((instance) =>
      h(
        "div",
        { class: "list-item" },
        h("span", { class: "swatch", style: `background: ${instance.color}` }),
        h("div", { class: "grow" }, h("strong", {}, instance.name), h("div", { class: "hint" }, `${instance.baseUrl} · ${instance.paths.length} knocks · ${instance.delayMs} ms`)),
        h("button", { onclick: () => edit({ ...instance, paths: [...instance.paths] }, false), "aria-label": `Edit ${instance.name}` }, "Edit"),
        h(
          "button",
          { onclick: () => edit({ ...instance, paths: [...instance.paths], id: crypto.randomUUID(), name: `${instance.name} (copy)` }, true), "aria-label": `Duplicate ${instance.name}` },
          "Duplicate",
        ),
        h("button", { class: "danger", onclick: () => void removeInstance(instance), "aria-label": `Delete ${instance.name}` }, "Delete"),
      ),
    ),
    h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => edit(newInstance(), true) }, "Add an instance")),
  );
}

function edit(instance: Instance, isNew: boolean): void {
  editing = { instance, isNew };
  drawInstances();
  app.querySelector<HTMLInputElement>("form.editor input")?.focus();
}

/**
 * Colour picker: the palette's 10 colours, plus "#" to type a hexadecimal
 * code. A colour outside the palette opens straight on the input.
 */
function colorPicker(initial: string): { el: HTMLElement; value: () => string } {
  let selected = initial.toLowerCase();
  let custom = !isPaletteColor(selected);
  const hex = h("input", { class: "hex", value: custom ? selected : "", placeholder: "#1e90ff", maxLength: 7, "aria-label": "Hexadecimal colour" });
  hex.spellcheck = false;
  const preview = h("span", { class: "swatch" });
  const hexRow = h("div", { class: "row hex-row" }, preview, hex);
  const chips: HTMLButtonElement[] = [];

  const refresh = () => {
    for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset["hex"] === (custom ? "custom" : selected)));
    hexRow.hidden = !custom;
    preview.style.background = normalizeHex(hex.value) ?? "transparent";
  };
  const chip = (value: string, title: string, label = "") => {
    const button = h("button", {
      type: "button",
      class: `chip${value === "custom" ? " custom" : ""}`,
      title,
      "aria-label": title,
      "data-hex": value,
      style: value === "custom" ? undefined : `background: ${value}`,
      onclick: () => {
        custom = value === "custom";
        if (!custom) selected = value;
        refresh();
        if (custom) hex.focus();
      },
    }, label);
    chips.push(button);
    return button;
  };

  hex.addEventListener("input", refresh);
  const el = h("div", {}, h("div", { class: "chips" }, ...PALETTE.map((c) => chip(c.hex, c.name)), chip("custom", "Other colour (hexadecimal)", "#")), hexRow);
  refresh();
  // Invalid input: returned as is, the instance validation reports it.
  return { el, value: () => (custom ? (normalizeHex(hex.value) ?? hex.value.trim()) : selected) };
}

function editor(errors: Partial<Record<InstanceField, string>> = {}, warnings: string[] = [], formError = ""): HTMLElement {
  const { instance, isNew } = editing as { instance: Instance; isNew: boolean };
  const name = h("input", { value: instance.name, required: true });
  const color = colorPicker(instance.color);
  const baseUrl = h("input", { value: instance.baseUrl, placeholder: "https://gate.example.com", required: true });
  const paths = h("textarea", { rows: 5, placeholder: "/segment-1\n/segment-2\n/segment-3" });
  paths.value = instance.paths.join("\n");
  paths.spellcheck = false;
  const delayMs = h("input", { type: "number", min: 0, max: 60000, step: 100, value: instance.delayMs });
  const probeUrl = h("input", { value: instance.probeUrl, placeholder: "https://protected-resource.example.com" });

  const read = (): Instance => ({
    ...instance,
    name: name.value.trim(),
    color: color.value(),
    baseUrl: normalizeBaseUrl(baseUrl.value) ?? baseUrl.value.trim(),
    paths: parsePaths(paths.value),
    delayMs: Number(delayMs.value),
    probeUrl: probeUrl.value.trim(),
  });

  const onsubmit = (event: Event) => {
    event.preventDefault();
    const candidate = read();
    editing = { instance: candidate, isNew };
    const result = validateInstance(candidate, instances);
    if (Object.keys(result.errors).length > 0) {
      drawInstances(result.errors, result.warnings);
      app.querySelector<HTMLElement>('form.editor [aria-invalid="true"]')?.focus();
      return;
    }
    // Called before any `await`: the browser only accepts the permission
    // request during the user's gesture (the click).
    const granted = browser.permissions.request({ origins: originPatterns(candidate) });
    void (async () => {
      if (!(await granted.catch(() => false))) {
        drawInstances({}, result.warnings, "Access denied: without it, the extension can neither knock nor probe.");
        return;
      }
      // An import may have removed the instance while it was being edited.
      const known = instances.some((i) => i.id === candidate.id);
      const next = known ? instances.map((i) => (i.id === candidate.id ? candidate : i)) : [...instances, candidate];
      await saveInstances(next);
      editing = null;
      drawInstances();
      if (result.warnings.length) alert(result.warnings.join("\n\n"));
    })();
  };

  return h(
    "section",
    { class: "card" },
    h("h2", {}, isNew ? "New instance" : `Edit "${instance.name}"`),
    h(
      "form",
      { class: "editor", onsubmit },
      h(
        "div",
        { class: "grid" },
        field("Name", name, undefined, errors.name),
        field("Colour", color.el, undefined, errors.color, true),
        field("G8Keeper URL", baseUrl, "origin only, no path", errors.baseUrl, true),
        field("Sequence segments", paths, "3 to 5, one per line, in order (SEQUENCE_PATHS)", errors.paths, true),
        field("Delay between two knocks (ms)", delayMs, "server step timeout: 20 s by default", errors.delayMs),
        field("Probe URL", probeUrl, "protected resource; empty = no probe", errors.probeUrl),
      ),
      warnings.length > 0 && h("div", { class: "stack", style: "margin-top: 0.75rem" }, ...warnings.map((w) => h("div", { class: "warning" }, w))),
      formError && h("div", { class: "error", role: "alert", style: "margin-top: 0.75rem" }, formError),
      h(
        "div",
        { class: "actions" },
        h("button", { type: "button", onclick: () => { editing = null; drawInstances(); } }, "Cancel"),
        h("button", { class: "primary", type: "submit" }, "Save"),
      ),
    ),
  );
}

// ——— Settings ———

function settingsSection(): HTMLElement {
  const autoLock = h("input", { type: "number", min: 1, max: 1440, value: settings.autoLockMinutes });
  const periodic = h("input", { type: "checkbox", checked: settings.periodicProbe });
  const interval = h("input", { type: "number", min: 1, max: 1440, value: settings.probeIntervalMinutes });
  const timeout = h("input", { type: "number", min: 500, max: 30000, step: 500, value: settings.probeTimeoutMs });
  const status = h("span", { class: "ok", role: "status" });
  const clamp = (value: string, min: number, max: number, fallback: number) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Settings"),
    h(
      "form",
      {
        onsubmit: async (event: Event) => {
          event.preventDefault();
          settings = {
            autoLockMinutes: clamp(autoLock.value, 1, 1440, settings.autoLockMinutes),
            periodicProbe: periodic.checked,
            probeIntervalMinutes: clamp(interval.value, 1, 1440, settings.probeIntervalMinutes),
            probeTimeoutMs: clamp(timeout.value, 500, 30000, settings.probeTimeoutMs),
          };
          await saveSettings(settings);
          send({ type: "settingsChanged" });
          // Out of range values were brought back within limits: show them.
          autoLock.value = String(settings.autoLockMinutes);
          interval.value = String(settings.probeIntervalMinutes);
          timeout.value = String(settings.probeTimeoutMs);
          status.textContent = "Settings saved.";
        },
        oninput: () => { status.textContent = ""; },
      },
      h(
        "div",
        { class: "grid" },
        field("Automatic lock (min)", autoLock, "after inactivity"),
        field("Probe timeout (ms)", timeout, "beyond it: unreachable"),
        h("div", {}, h("label", { class: "inline" }, periodic, "Periodic background probe")),
        field("Probe interval (min)", interval),
      ),
      h("div", { class: "actions" }, status, h("span", { class: "grow" }), h("button", { class: "primary", type: "submit" }, "Save settings")),
    ),
  );
}

// ——— Export / import ———

/** File read and decrypted, waiting for the "add" or "replace" choice. */
let pendingImport: (ImportResult & { fileName: string }) | null = null;
const exportButton = h("button", { class: "primary", type: "submit" }, "Export");

function download(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = h("a", { href: url, download: fileName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportForm(): HTMLElement {
  const pass = h("input", { type: "password", autocomplete: "new-password", required: true, minLength: MIN_PASSWORD_LENGTH });
  const confirmPass = h("input", { type: "password", autocomplete: "new-password", required: true });
  const message = h("div", { role: "status" });
  const button = exportButton;
  button.disabled = instances.length === 0;
  return h(
    "form",
    {
      onsubmit: async (event: Event) => {
        event.preventDefault();
        message.className = "error";
        if (pass.value !== confirmPass.value) {
          message.textContent = "The two passwords differ.";
          return;
        }
        button.disabled = true;
        message.textContent = "";
        try {
          const text = await exportConfig({ instances, settings }, pass.value);
          download(text, `g8keeper-config-${new Date().toISOString().slice(0, 10)}.json`);
          message.className = "ok";
          message.textContent = `${instances.length} instance(s) exported.`;
          pass.value = confirmPass.value = "";
        } catch (e) {
          message.textContent = (e as Error).message;
        }
        button.disabled = instances.length === 0;
      },
    },
    h("h3", {}, "Export"),
    h("p", { class: "hint" }, "Instances and settings, in a file encrypted with the password chosen here (it may be the master password). It will be asked for on import."),
    h("div", { class: "grid" }, field("File password", pass, `at least ${MIN_PASSWORD_LENGTH} characters`), field("Confirm", confirmPass)),
    h("div", { class: "actions" }, message, h("span", { class: "grow" }), button),
  );
}

function importForm(): HTMLElement {
  if (pendingImport) return importChoice(pendingImport);
  const file = h("input", { type: "file", accept: ".json,application/json", required: true });
  const pass = h("input", { type: "password", autocomplete: "off", required: true });
  const message = h("div", { class: "error", role: "alert" });
  const button = h("button", { class: "primary", type: "submit" }, "Read the file");
  return h(
    "form",
    {
      onsubmit: async (event: Event) => {
        event.preventDefault();
        const selected = file.files?.[0];
        if (!selected) return;
        button.disabled = true;
        message.textContent = "";
        try {
          if (selected.size > 1_000_000) throw new Error("File too large to be a G8Keeper export.");
          pendingImport = { ...(await importConfig(await selected.text(), pass.value)), fileName: selected.name };
          drawTransfer();
        } catch (e) {
          message.textContent = (e as Error).message;
          button.disabled = false;
        }
      },
    },
    h("h3", {}, "Import"),
    h("div", { class: "grid" }, field("Exported file", file), field("File password", pass)),
    h("div", { class: "actions" }, message, h("span", { class: "grow" }), button),
  );
}

function importChoice(result: ImportResult & { fileName: string }): HTMLElement {
  const message = h("div", { class: "error", role: "alert" });
  const apply = (mode: "merge" | "replace") => {
    const next = mergeInstances(instances, result.instances, mode);
    // Before any `await`: the permission request must stay within the click.
    const origins = [...new Set(next.flatMap(originPatterns))];
    const granted = origins.length ? browser.permissions.request({ origins }) : Promise.resolve(true);
    void (async () => {
      if (!(await granted.catch(() => false))) {
        message.textContent = "Access denied: without it, the imported instances can neither knock nor probe.";
        return;
      }
      await saveInstances(next);
      if (mode === "replace") {
        settings = result.settings;
        await saveSettings(settings);
        send({ type: "settingsChanged" });
        drawSettings();
      }
      pendingImport = null;
      if (!editing) drawInstances();
      drawTransfer();
    })();
  };
  const names = result.instances.map((i) => i.name).join(", ");
  return h(
    "div",
    { class: "stack" },
    h("h3", {}, "Import"),
    h(
      "div",
      { class: "notice" },
      h("strong", {}, result.fileName),
      `: ${result.instances.length} instance(s)`,
      names && ` (${names})`,
      ".",
      result.rejected > 0 && h("div", { class: "warning" }, `${result.rejected} invalid instance(s) dropped.`),
    ),
    message,
    h(
      "div",
      { class: "actions" },
      h("button", { type: "button", onclick: () => { pendingImport = null; drawTransfer(); } }, "Cancel"),
      h("button", { type: "button", disabled: result.instances.length === 0, onclick: () => apply("merge") }, "Add to the current instances"),
      h("button", { type: "button", class: "danger", onclick: () => apply("replace") }, "Replace everything (instances and settings)"),
    ),
  );
}

function transferSection(): HTMLElement {
  return h("section", { class: "card stack" }, h("h2", {}, "Export / import"), exportForm(), h("hr", {}), importForm());
}

// ——— Security ———

function securitySection(): HTMLElement {
  const current = h("input", { type: "password", autocomplete: "current-password", required: true });
  const next = h("input", { type: "password", autocomplete: "new-password", required: true, minLength: MIN_PASSWORD_LENGTH });
  const confirmNext = h("input", { type: "password", autocomplete: "new-password", required: true });
  const message = h("div", { role: "status" });
  const button = h("button", { class: "primary", type: "submit" }, "Change the password");

  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Security"),
    h(
      "form",
      {
        onsubmit: async (event: Event) => {
          event.preventDefault();
          message.className = "error";
          if (next.value !== confirmNext.value) {
            message.textContent = "The two new passwords differ.";
            return;
          }
          button.disabled = true;
          message.textContent = "";
          try {
            await changePassword(current.value, next.value);
            message.className = "ok";
            message.textContent = "Password changed.";
            for (const input of [current, next, confirmNext]) input.value = "";
          } catch (e) {
            message.textContent = (e as Error).message;
          }
          button.disabled = false;
        },
      },
      h(
        "div",
        { class: "grid" },
        field("Current password", current, undefined, undefined, true),
        field("New password", next, `at least ${MIN_PASSWORD_LENGTH} characters`),
        field("Confirm", confirmNext),
      ),
      h("div", { class: "actions" }, message, h("span", { class: "grow" }), button),
    ),
    h(
      "div",
      { class: "actions", style: "border-top: 1px solid var(--border); padding-top: 1rem" },
      h("span", { class: "grow hint" }, "Erases every instance, the settings and the password."),
      h("button", { class: "danger", onclick: () => void reset() }, "Reset everything"),
    ),
  );
}

// Each section is redrawn on its own: what is being typed in the others stays.
let instancesEl: HTMLElement;
let settingsEl: HTMLElement;
let transferEl: HTMLElement;

function replaced(old: HTMLElement, next: HTMLElement): HTMLElement {
  old.replaceWith(next);
  return next;
}

function drawInstances(errors?: Partial<Record<InstanceField, string>>, warnings?: string[], formError?: string): void {
  instancesEl = replaced(instancesEl, editing ? editor(errors, warnings, formError) : instanceList());
}

function drawSettings(): void {
  settingsEl = replaced(settingsEl, settingsSection());
}

function drawTransfer(): void {
  transferEl = replaced(transferEl, transferSection());
}

function renderUnlocked(): void {
  instancesEl = editing ? editor() : instanceList();
  settingsEl = settingsSection();
  transferEl = transferSection();
  mount(app, header(true), instancesEl, settingsEl, transferEl, securitySection());
}

async function render(): Promise<void> {
  if (!(await hasVault())) return renderCreate();
  if (!(await isUnlocked())) {
    editing = null;
    pendingImport = null;
    return renderLocked();
  }
  [{ instances }, settings] = await Promise.all([readVault(), getSettings()]);
  renderUnlocked();
}

void render();
