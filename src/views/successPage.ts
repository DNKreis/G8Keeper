import { config } from "../config.ts";
import { ALLOWED_DURATIONS, DEFAULT_TRUST_DURATION, DURATION_LABELS } from "../services/hipeApi.ts";

/**
 * Machine-readable data of the pending decision: the browser extension
 * (`extension/` folder) reads it from the
 * `<script type="application/json" id="g8keeper-decision">` block to offer
 * the duration choice without opening the page. This format is a contract
 * with the extension: changing it means updating the extension.
 *
 * No leak: this page is only served after a complete sequence, with a
 * valid token, to the same IP.
 */
export function decisionPayload(decisionId: string): string {
  return scriptJson({
    decisionId,
    durations: ALLOWED_DURATIONS,
    timeoutSeconds: Math.round(config.decisionTimeoutMs / 1000),
  });
}

/**
 * JSON safe to put in a <script> tag: `<` is escaped, so the value cannot
 * close the tag that holds it (`</script>`).
 */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** "2 minutes", "90 seconds"… for the page text. */
function describeTimeout(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} minute${minutes > 1 ? "s" : ""}`;
  }
  return `${seconds} second${seconds > 1 ? "s" : ""}`;
}

/**
 * Builds the success page HTML, with the trust duration choice form.
 *
 * Deliberately a plain function returning a string: no template engine,
 * no extra dependency. CSS and JS are inline: a single HTML file to serve.
 *
 * `decisionId` is injected server side and passed as is to the client
 * script, which sends it back in the fetch() call: that is how the server
 * knows which pending decision the choice belongs to. `nonce` is the one
 * of the response's Content-Security-Policy (see successRoute.ts).
 */
export function renderSuccessPage(decisionId: string, ip: string, nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Access granted</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: dark;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0f172a;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 1.5rem;
    }
    .card {
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 12px;
      padding: 2.5rem 2rem;
      max-width: 450px;
      width: 100%;
      text-align: center;
    }
    .icon {
      font-size: 2.5rem;
      margin-bottom: 1rem;
    }
    h1 {
      font-size: 1.4rem;
      margin: 0 0 0.5rem;
      color: #f8fafc;
    }
    p {
      margin: 0 0 1.5rem;
      color: #94a3b8;
      font-size: 0.95rem;
      line-height: 1.5;
    }
    .durations {
      display: flex;
      gap: 0.6rem;
      justify-content: center;
    }
    button {
      flex: 1;
      background: #334155;
      color: #f8fafc;
      border: 1px solid #475569;
      border-radius: 8px;
      padding: 0.7rem 0.5rem;
      font-size: 0.95rem;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    button:hover:not(:disabled) {
      background: #475569;
    }
    button:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .status {
      margin-top: 1.2rem;
      font-size: 0.85rem;
      color: #64748b;
      min-height: 1.2em;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✅</div>
    <h1 id="title">Access granted</h1>
    <p>Choose how long to trust your IP address.</p>
    <p>Without an answer within ${describeTimeout(config.decisionTimeoutMs)}, ${DURATION_LABELS[DEFAULT_TRUST_DURATION]} will be applied automatically.</p>
    <div class="durations">
      ${ALLOWED_DURATIONS.map((d) => `<button data-duration="${d}">${DURATION_LABELS[d]}</button>`).join("")}
    </div>
    <div class="status" id="status"></div>
  </div>

  <script type="application/json" id="g8keeper-decision">${decisionPayload(decisionId)}</script>
  <script nonce="${nonce}">
    (function () {
      var decisionId = ${scriptJson(decisionId)};
      var clientIp = ${scriptJson(ip)};
      var buttons = document.querySelectorAll("button[data-duration]");
      var statusEl = document.getElementById("status");

      document.getElementById("title").textContent = "Access granted: " + clientIp;

      function disableAll() {
        buttons.forEach(function (btn) { btn.disabled = true; });
      }

      buttons.forEach(function (btn) {
        btn.addEventListener("click", function () {
          var duration = btn.getAttribute("data-duration");
          disableAll();
          statusEl.textContent = "Saving...";

          fetch("/choose-duration", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ decisionId: decisionId, duration: duration }),
          })
            .then(function (res) {
              if (res.ok) {
                statusEl.textContent = "Confirmed: " + duration + ".";
              } else {
                statusEl.textContent = "This choice is no longer valid (session expired).";
              }
            })
            .catch(function () {
              statusEl.textContent = "Network error, please try again.";
              buttons.forEach(function (b) { b.disabled = false; });
            });
        });
      });
    })();
  </script>
</body>
</html>`;
}
