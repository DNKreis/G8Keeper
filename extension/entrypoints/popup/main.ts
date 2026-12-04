import "../../assets/common.css";
import "./style.css";
import { browser } from "wxt/browser";
import { formatAgo, h, mount } from "../../lib/dom";
import { getRuntime, onRuntimeChange, type RuntimeMap, send } from "../../lib/state";
import type { Instance, InstanceRuntime } from "../../lib/types";
import { hasVault, isUnlocked, lock, readVault, unlock } from "../../lib/vault";

const app = document.getElementById("app") as HTMLElement;
let instances: Instance[] = [];
let runtime: RuntimeMap = {};

const openOptions = () => {
  void browser.runtime.openOptionsPage();
  window.close();
};

function header(unlocked: boolean): HTMLElement {
  return h(
    "header",
    {},
    h("h1", {}, "G8Keeper"),
    unlocked && h("button", { class: "icon", title: "Probe now", onclick: () => send({ type: "probe" }) }, "↻"),
    unlocked && h("button", { class: "icon", title: "Lock", onclick: async () => { await lock(); send({ type: "lock" }); await render(); } }, "🔒"),
    h("button", { class: "icon", title: "Options", onclick: openOptions }, "⚙"),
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
  const input = h("input", { type: "password", placeholder: "Password", autocomplete: "current-password", required: true });
  const error = h("div", { class: "error" });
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
        h("button", { disabled: decision.sending, onclick: () => send({ type: "choose", id, duration }) }, duration),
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
          disabled: running,
          onclick: () => {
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
  mount(app, header(true), ...instances.map(instanceCard));
}

async function render(): Promise<void> {
  if (!(await hasVault())) return renderSetup();
  if (!(await isUnlocked())) return renderLocked();
  instances = (await readVault()).instances;
  runtime = await getRuntime();
  renderUnlocked();
}

// Automatic lock while the popup is open.
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes["vaultKey"] && changes["vaultKey"].newValue === undefined) void render();
});

onRuntimeChange(async (next) => {
  runtime = next;
  if (await isUnlocked()) renderUnlocked();
  else await render();
});

// Countdown and "… ago" kept up to date in place; when the countdown
// ends, redraw to remove the buttons.
setInterval(() => {
  for (const el of app.querySelectorAll<HTMLElement>("[data-at]")) el.textContent = formatAgo(Number(el.dataset["at"]));
  for (const el of app.querySelectorAll<HTMLElement>("[data-expires]")) {
    const remaining = Math.ceil((Number(el.dataset["expires"]) - Date.now()) / 1000);
    if (remaining <= 0) return renderUnlocked();
    el.textContent = `(${remaining} s)`;
  }
}, 1000);

void (async () => {
  await render();
  if (await isUnlocked()) {
    send({ type: "activity" });
    send({ type: "probe" });
  }
})();
