import "../../assets/common.css";
import "./style.css";
import { browser } from "wxt/browser";
import { type AccessMap, getAccess, onAccessChange, REMINDER_MS } from "../../lib/access";
import { formatAgo, formatRemaining, h, mount } from "../../lib/dom";
import { getRuntime, onRuntimeChange, type RuntimeMap, send } from "../../lib/state";
import type { Instance, InstanceRuntime } from "../../lib/types";
import { hasVault, isUnlocked, lock, readVault, unlock } from "../../lib/vault";

const app = document.getElementById("app") as HTMLElement;
let instances: Instance[] = [];
let runtime: RuntimeMap = {};
let access: AccessMap = {};

const live = document.getElementById("live") as HTMLElement;

const openOptions = () => {
  void browser.runtime.openOptionsPage();
  window.close();
};

/** Symbol button: `label` is its tooltip and its name for screen readers. */
function iconButton(symbol: string, label: string, onclick: () => void): HTMLElement {
  return h("button", { class: "icon", title: label, "aria-label": label, "data-key": label, onclick }, symbol);
}

function header(unlocked: boolean): HTMLElement {
  return h(
    "header",
    {},
    h("img", { class: "logo", src: "/icon/48.png", width: 24, height: 24, alt: "" }),
    h("h1", {}, "G8Keeper"),
    unlocked && iconButton("↻", "Probe now", () => send({ type: "probe" })),
    unlocked && iconButton("🔒", "Lock", async () => { await lock(); send({ type: "lock" }); await render(); }),
    iconButton("⚙", "Options", openOptions),
  );
}

function renderSetup(): void {
  mount(
    app,
    header(false),
    h(
      "div",
      { class: "card empty stack" },
      h("p", {}, "No configuration yet."),
      h("button", { class: "primary", onclick: openOptions }, "Set up"),
    ),
  );
}

function renderLocked(): void {
  const input = h("input", { type: "password", placeholder: "Password", "aria-label": "Password", autocomplete: "current-password", required: true });
  const error = h("div", { class: "error", role: "alert" });
  const button = h("button", { class: "primary", type: "submit" }, "Unlock");
  const form = h(
    "form",
    {
      class: "unlock stack",
      onsubmit: async (event: Event) => {
        event.preventDefault();
        button.disabled = true;
        error.textContent = "";
        const ok = await unlock(input.value);
        if (!ok) {
          error.textContent = "Wrong password.";
          button.disabled = false;
          input.select();
          return;
        }
        send({ type: "unlocked" });
        await render();
      },
    },
    input,
    error,
    button,
  );
  mount(app, header(false), form);
  input.focus();
}

/** "… ago" text updated in place, without redrawing (a click in progress would be lost). */
function ago(at: number): HTMLElement {
  return h("span", { "data-at": at }, formatAgo(at));
}

function probeLine(state: InstanceRuntime, instance: Instance): HTMLElement | null {
  if (!instance.probeUrl.trim()) return h("div", { class: "status muted" }, "No probe configured");
  const probe = state.probe;
  if (!probe) return h("div", { class: "status muted row" }, h("span", { class: "dot" }), "Unknown status");
  const label = probe.status === "up" ? "Reachable" : `Unreachable${probe.detail ? ` (${probe.detail})` : ""}`;
  return h("div", { class: "status row" }, h("span", { class: `dot ${probe.status}` }), `${label} · `, ago(probe.at));
}

/** When the access granted by the last sequence ends; hidden while its duration is being chosen. */
function accessLine(id: string, state: InstanceRuntime): HTMLElement | null {
  const end = access[id]?.expiresAt;
  if (!end) return null;
  const decision = state.decision;
  if (decision && !decision.chosen && Date.now() < decision.expiresAt) return null;
  const left = end - Date.now();
  if (left <= 0) return h("div", { class: "status muted" }, "Access ended · ", ago(end));
  return h(
    "div",
    { class: `status${left <= REMINDER_MS ? " warning" : ""}` },
    "Access ends in ",
    h("span", { "data-until": end }, formatRemaining(left)),
  );
}

/** Announces the end of a sequence to screen readers (the cards are redrawn: they cannot do it). */
function announce(previous: RuntimeMap, next: RuntimeMap): void {
  for (const { id, name } of instances) {
    const knock = next[id]?.knock;
    if (!knock || knock.status === previous[id]?.knock?.status) continue;
    if (knock.status === "success") live.textContent = `${name}: sequence accepted.`;
    else if (knock.status === "error") live.textContent = `${name}: ${knock.message}`;
    else live.textContent = `${name}: knocking…`;
  }
}

function knockLine(state: InstanceRuntime): HTMLElement | null {
  const knock = state.knock;
  if (!knock) return null;
  if (knock.status === "running") return h("div", { class: "status muted" }, knock.step === 0 ? "Starting…" : `Knock ${knock.step}/${knock.total}…`);
  if (knock.status === "error") return h("div", { class: "status error" }, knock.message);
  return h("div", { class: "status ok" }, "Sequence accepted · ", ago(knock.at));
}

function decisionBlock(id: string, state: InstanceRuntime): HTMLElement | null {
  const decision = state.decision;
  if (!decision) return null;
  if (decision.chosen) return h("div", { class: "status ok" }, `Duration confirmed: ${decision.chosen}.`);
  const remaining = Math.ceil((decision.expiresAt - Date.now()) / 1000);
  if (remaining <= 0) return h("div", { class: "status muted" }, "No choice: the server applied the default duration.");
  return h(
    "div",
    { class: "status" },
    h("div", {}, "Trust duration ", h("span", { class: "muted", "data-expires": decision.expiresAt }, `(${remaining} s)`)),
    h(
      "div",
      { class: "durations" },
      ...decision.durations.map((duration) =>
        h("button", { "aria-disabled": decision.sending, "data-key": `${id}:${duration}`, onclick: () => { if (!decision.sending) send({ type: "choose", id, duration }); } }, duration),
      ),
    ),
    decision.error && h("div", { class: "error" }, decision.error),
  );
}

function instanceCard(instance: Instance): HTMLElement {
  const state = runtime[instance.id] ?? {};
  const running = state.knock?.status === "running";
  return h(
    "div",
    { class: "card instance", style: `border-left-color: ${instance.color}` },
    h(
      "div",
      { class: "row" },
      h("div", { class: "name grow", title: instance.baseUrl }, instance.name),
      h(
        "button",
        {
          class: "primary",
          // Not `disabled`: it would lose the keyboard focus.
          "aria-disabled": running,
          "aria-label": `Knock: ${instance.name}`,
          "data-key": instance.id,
          onclick: () => {
            if (running) return;
            send({ type: "knock", id: instance.id });
            send({ type: "activity" });
          },
        },
        running ? "…" : "Knock",
      ),
    ),
    probeLine(state, instance),
    knockLine(state),
    decisionBlock(instance.id, state),
    accessLine(instance.id, state),
  );
}

function renderUnlocked(): void {
  if (instances.length === 0) {
    mount(
      app,
      header(true),
      h("div", { class: "card empty stack" }, h("p", {}, "No instance."), h("button", { class: "primary", onclick: openOptions }, "Add an instance")),
    );
    return;
  }
  // Everything is rebuilt: the keyboard focus goes back to the same button.
  const key = (document.activeElement as HTMLElement | null)?.dataset["key"];
  mount(app, header(true), ...instances.map(instanceCard));
  if (key) [...app.querySelectorAll<HTMLElement>("[data-key]")].find((el) => el.dataset["key"] === key)?.focus();
}

async function render(): Promise<void> {
  if (!(await hasVault())) return renderSetup();
  if (!(await isUnlocked())) return renderLocked();
  instances = (await readVault()).instances;
  [runtime, access] = await Promise.all([getRuntime(), getAccess()]);
  renderUnlocked();
}

// Automatic lock while the popup is open.
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes["vaultKey"] && changes["vaultKey"].newValue === undefined) void render();
});

onRuntimeChange(async (next) => {
  announce(runtime, next);
  runtime = next;
  if (await isUnlocked()) renderUnlocked();
  else await render();
});

onAccessChange(async (next) => {
  access = next;
  if (await isUnlocked()) renderUnlocked();
});

// The background knows a popup is open: no notification then. It may be
// stopped and started again meanwhile, hence the new connection.
function connect(): void {
  browser.runtime.connect({ name: "popup" }).onDisconnect.addListener(connect);
}
connect();

// Countdown and "… ago" kept up to date in place; when the countdown
// ends, redraw to remove the buttons.
setInterval(() => {
  for (const el of app.querySelectorAll<HTMLElement>("[data-at]")) el.textContent = formatAgo(Number(el.dataset["at"]));
  for (const el of app.querySelectorAll<HTMLElement>("[data-expires]")) {
    const remaining = Math.ceil((Number(el.dataset["expires"]) - Date.now()) / 1000);
    if (remaining <= 0) return renderUnlocked();
    el.textContent = `(${remaining} s)`;
  }
  for (const el of app.querySelectorAll<HTMLElement>("[data-until]")) {
    const left = Number(el.dataset["until"]) - Date.now();
    if (left <= 0) return renderUnlocked();
    el.textContent = formatRemaining(left);
    el.parentElement?.classList.toggle("warning", left <= REMINDER_MS);
  }
}, 1000);

void (async () => {
  await render();
  if (await isUnlocked()) {
    send({ type: "activity" });
    send({ type: "probe" });
  }
})();
