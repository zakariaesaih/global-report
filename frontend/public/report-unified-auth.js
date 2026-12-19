/* Unified Aura Mailer Email + Telegram 2FA Login Shim for Global Report */
(function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function enhanceLoginFormLabels() {
    const labels = document.querySelectorAll("label");
    for (const lbl of labels) {
      if ((lbl.textContent || "").trim() === "Username or Email") {
        lbl.textContent = "Email (Aura Mailer Account)";
        const inp = lbl.parentElement && lbl.parentElement.querySelector("input");
        if (inp) {
          inp.placeholder = "you@aura.com";
          inp.setAttribute("autocomplete", "email");
        }
      }
    }
  }

  const mo = new MutationObserver(() => enhanceLoginFormLabels());
  if (document.documentElement) {
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
  document.addEventListener("DOMContentLoaded", enhanceLoginFormLabels);

  function showTelegram2FAModal(challengeData) {
    return new Promise((resolve) => {
      const existing = document.getElementById("gr-tfa-overlay");
      if (existing) existing.remove();

      let pollTimer = null;
      const token = String(challengeData.challenge_token || "");
      const bot = challengeData.bot_username ? `@${esc(challengeData.bot_username)}` : "Telegram";
      const target = esc(challengeData.masked_target || "Telegram DM");
      const warn = challengeData.dm_warning
        ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:8px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.35);color:#fca5a5;font-size:12px;">${esc(challengeData.dm_warning)}</div>`
        : "";

      const overlay = document.createElement("div");
      overlay.id = "gr-tfa-overlay";
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:99999;background:rgba(2,6,23,0.82);backdrop-filter:blur(6px);" +
        "display:flex;align-items:center;justify-content:center;padding:16px;";
      overlay.innerHTML = `
        <div style="width:100%;max-width:420px;background:#0f172a;border:1px solid #334155;border-radius:16px;padding:24px;color:#f8fafc;box-shadow:0 24px 60px rgba(0,0,0,0.6);font-family:system-ui,-apple-system,sans-serif;">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
            <span style="font-size:22px;">🔐</span>
            <div>
              <div style="font-weight:700;font-size:16px;">Telegram 2FA Verification</div>
              <div style="font-size:12px;color:#94a3b8;">Global Report · Unified Aura Mailer Security</div>
            </div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;background:rgba(14,165,233,0.1);border:1px solid rgba(56,189,248,0.28);font-size:12.5px;color:#cbd5e1;line-height:1.5;margin-bottom:14px;">
            Sent to <strong style="color:#f8fafc;">${target}</strong> via <strong style="color:#38bdf8;">${bot}</strong>.<br/>
            Tap <strong>✅ Approve Login</strong> in Telegram to continue automatically, or enter your 6-digit code / backup code.
          </div>
          ${warn}
          <div id="gr-tfa-status" style="font-size:12px;color:#38bdf8;margin-bottom:10px;">⏳ Waiting for 1-tap approval or code...</div>
          <div id="gr-tfa-err" style="display:none;margin-bottom:10px;padding:9px 12px;border-radius:8px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-size:12.5px;"></div>
          <form id="gr-tfa-form">
            <label style="display:block;font-size:12px;font-weight:500;color:#cbd5e1;margin-bottom:6px;">6-Digit Code or Backup Code (XXXX-XXXX)</label>
            <input id="gr-tfa-code" type="text" autocomplete="one-time-code" placeholder="123456 or ABCD-EFGH" required
              style="width:100%;box-sizing:border-box;padding:11px 14px;border-radius:10px;background:#020617;border:1px solid #475569;color:#ffffff;font-size:16px;letter-spacing:0.15em;text-align:center;font-family:ui-monospace,monospace;outline:none;margin-bottom:12px;" />
            <button type="submit" id="gr-tfa-submit"
              style="width:100%;padding:11px;border-radius:10px;border:none;background:linear-gradient(135deg,#2563eb,#0ea5e9);color:#fff;font-weight:600;font-size:14px;cursor:pointer;">
              Verify &amp; Sign In
            </button>
          </form>
          <div style="display:flex;justify-content:space-between;margin-top:14px;">
            <button type="button" id="gr-tfa-resend" style="background:none;border:none;color:#38bdf8;font-size:12.5px;cursor:pointer;padding:4px 0;">↻ Resend Code</button>
            <button type="button" id="gr-tfa-cancel" style="background:none;border:none;color:#94a3b8;font-size:12.5px;cursor:pointer;padding:4px 0;">Cancel</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      const errEl = overlay.querySelector("#gr-tfa-err");
      const statusEl = overlay.querySelector("#gr-tfa-status");
      const codeEl = overlay.querySelector("#gr-tfa-code");
      const submitBtn = overlay.querySelector("#gr-tfa-submit");
      const resendBtn = overlay.querySelector("#gr-tfa-resend");
      const cancelBtn = overlay.querySelector("#gr-tfa-cancel");

      function cleanup() {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        overlay.remove();
      }

      function showErr(msg) {
        errEl.textContent = msg;
        errEl.style.display = "block";
      }

      function finishOk(data) {
        cleanup();
        resolve(
          new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }

      function finishCancel(detail) {
        cleanup();
        resolve(
          new Response(JSON.stringify({ detail: detail || "2FA verification cancelled" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      }

      overlay.querySelector("#gr-tfa-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        errEl.style.display = "none";
        const code = (codeEl.value || "").trim();
        if (!code) return;
        submitBtn.disabled = true;
        try {
          const r = await origFetch("/api/auth/2fa/verify", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challenge_token: token, code }),
          });
          const data = await r.json().catch(() => ({}));
          if (r.ok && data && data.user) {
            finishOk(data);
          } else {
            showErr(data.detail || data.error || "Invalid verification code.");
          }
        } catch (err) {
          showErr(err.message || "Network error during verification.");
        } finally {
          submitBtn.disabled = false;
        }
      });

      resendBtn.addEventListener("click", async () => {
        errEl.style.display = "none";
        resendBtn.disabled = true;
        try {
          const r = await origFetch("/api/auth/2fa/resend", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challenge_token: token }),
          });
          const data = await r.json().catch(() => ({}));
          if (r.ok) {
            statusEl.textContent = "✅ " + (data.message || "New code sent to Telegram DM.");
          } else {
            showErr(data.detail || data.error || "Could not resend code.");
          }
        } catch (err) {
          showErr(err.message || "Could not resend code.");
        } finally {
          setTimeout(() => { resendBtn.disabled = false; }, 3000);
        }
      });

      cancelBtn.addEventListener("click", () => finishCancel("Login cancelled."));

      pollTimer = setInterval(async () => {
        try {
          const r = await origFetch("/api/auth/2fa/poll", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challenge_token: token }),
          });
          const data = await r.json().catch(() => null);
          if (!data) return;
          if (r.ok && data.status === "logged_in" && data.user) {
            finishOk(data);
            return;
          }
          if (data.status === "denied" || data.status === "expired") {
            finishCancel(data.error || "2FA challenge expired or denied.");
          }
        } catch (_) {}
      }, 2000);

      setTimeout(() => { try { codeEl.focus(); } catch (_) {} }, 50);
    });
  }

  function showTelegram2FASetupModal(setupData) {
    return new Promise((resolve) => {
      const setupToken = String(setupData.setup_token || "");
      const botName = String(setupData.bot_username || "auraupdates_bot");
      const botId = String(setupData.bot_id || "");
      const botLink = String(setupData.bot_link || `https://t.me/${botName}?start=2fa`);
      const assignedHandle = String(
        setupData.assigned_tg_handle ||
        (setupData.assigned_tg_username ? ("@" + String(setupData.assigned_tg_username).replace(/^@+/, "")) : "") ||
        setupData.assigned_tg_chat_id ||
        ""
      ).trim();
      const locked = !!setupData.tg_chat_id_locked && !!assignedHandle;

      const overlay = document.createElement("div");
      overlay.id = "gr-tfa-setup-overlay";
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:99999;background:rgba(2,6,23,0.78);backdrop-filter:blur(6px);" +
        "display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;";
      overlay.innerHTML = `
        <div id="gr-tfa-setup-card" style="width:100%;max-width:460px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:16px;padding:22px;box-shadow:0 24px 64px rgba(0,0,0,0.6);">
          <div style="font-size:17px;font-weight:700;margin-bottom:6px;">🛡️ Mandatory Telegram 2FA Setup</div>
          <div style="font-size:12.5px;color:#cbd5e1;line-height:1.45;margin-bottom:12px;">
            Two-Factor Authentication is required for every AURA user before entering Global Report.
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:rgba(56,189,248,0.10);border:1px solid rgba(56,189,248,0.35);margin-bottom:12px;font-size:12px;line-height:1.45;">
            <div style="font-weight:700;margin-bottom:5px;">Step 1: Start our Telegram Bot in DM</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
              <div><strong>@${esc(botName)}</strong>${botId ? ` <span style="opacity:0.75;">(ID: ${esc(botId)})</span>` : ""}</div>
              <a href="${esc(botLink)}" target="_blank" rel="noopener" style="padding:5px 10px;border-radius:7px;background:#0284c7;color:#fff;font-weight:700;text-decoration:none;font-size:12px;">✈️ Open Bot &amp; Start ↗</a>
            </div>
            <div style="color:#cbd5e1;">${locked
              ? `Signed into Telegram as <strong>${esc(assignedHandle)}</strong>, open @${esc(botName)} and tap Start (/start) so it can DM your 2FA codes.`
              : `Open @${esc(botName)} and tap Start (/start), then enter your Telegram @username below.`}</div>
          </div>
          <div id="gr-tfa-s-err" style="display:none;background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.45);color:#fca5a5;font-size:12px;border-radius:8px;padding:8px 10px;margin-bottom:10px;"></div>
          <div id="gr-tfa-s-ok" style="display:none;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.45);color:#6ee7b7;font-size:12px;border-radius:8px;padding:8px 10px;margin-bottom:10px;"></div>
          <div style="margin-bottom:10px;">
            <label style="display:flex;justify-content:space-between;font-size:12px;color:#cbd5e1;margin-bottom:4px;">
              <span>Step 2: Telegram @username</span>
              ${locked ? `<span style="color:#34d399;font-weight:700;">✓ Assigned by Admin</span>` : ""}
            </label>
            <div style="display:flex;gap:8px;">
              <input id="gr-tfa-s-tgid" type="text" value="${esc(assignedHandle)}" ${locked ? "readonly" : ""} placeholder="@example"
                style="flex:1;padding:9px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:#1e293b;color:#f8fafc;font-family:monospace;font-size:13px;" />
              <button type="button" id="gr-tfa-s-send" style="padding:9px 12px;border-radius:8px;border:none;background:#0ea5e9;color:#fff;font-weight:700;cursor:pointer;font-size:12.5px;white-space:nowrap;">📨 Send Code</button>
            </div>
          </div>
          <form id="gr-tfa-s-form">
            <label style="display:block;font-size:12px;color:#cbd5e1;margin-bottom:4px;">Step 3: 6-Digit Verification Code from DM</label>
            <input id="gr-tfa-s-code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" required
              style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:#1e293b;color:#f8fafc;font-family:monospace;font-size:16px;letter-spacing:0.16em;text-align:center;margin-bottom:10px;" />
            <button type="submit" id="gr-tfa-s-submit" style="width:100%;padding:10px;border-radius:8px;border:none;background:#10b981;color:#fff;font-weight:700;cursor:pointer;font-size:13.5px;">✅ Verify, Activate 2FA &amp; Sign In</button>
          </form>
          <div style="margin-top:10px;text-align:right;">
            <button type="button" id="gr-tfa-s-cancel" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:12px;">Cancel</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      const errEl = overlay.querySelector("#gr-tfa-s-err");
      const okEl = overlay.querySelector("#gr-tfa-s-ok");
      const tgEl = overlay.querySelector("#gr-tfa-s-tgid");
      const sendBtn = overlay.querySelector("#gr-tfa-s-send");
      const codeEl = overlay.querySelector("#gr-tfa-s-code");
      const subBtn = overlay.querySelector("#gr-tfa-s-submit");
      const cardEl = overlay.querySelector("#gr-tfa-setup-card");

      const showErr = (m) => { okEl.style.display = "none"; errEl.textContent = m; errEl.style.display = "block"; };
      const showOk = (m) => { errEl.style.display = "none"; okEl.textContent = m; okEl.style.display = "block"; };

      sendBtn.addEventListener("click", async () => {
        const handle = (tgEl.value || "").trim();
        if (!locked && !handle) return showErr(`Open @${botName} in Telegram, tap Start, then enter your Telegram @username above.`);
        sendBtn.disabled = true;
        sendBtn.textContent = "Sending...";
        try {
          const r = await origFetch("/api/auth/2fa/setup-login/send", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ setup_token: setupToken, tg_handle: handle, tg_chat_id: handle }),
          });
          const data = await r.json().catch(() => ({}));
          if (r.ok && data.ok) {
            showOk(data.message || "Verification code sent to Telegram DM!");
            setTimeout(() => { try { codeEl.focus(); } catch (_) {} }, 40);
          } else {
            showErr(data.detail || data.error || "Could not send verification code.");
          }
        } catch (err) {
          showErr(err.message || "Network error sending code.");
        } finally {
          sendBtn.disabled = false;
          sendBtn.textContent = "📨 Send Code";
        }
      });

      overlay.querySelector("#gr-tfa-s-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = (codeEl.value || "").trim();
        if (!code) return;
        subBtn.disabled = true;
        subBtn.textContent = "Activating 2FA...";
        try {
          const r = await origFetch("/api/auth/2fa/setup-login/confirm", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ setup_token: setupToken, code }),
          });
          const data = await r.json().catch(() => ({}));
          if (r.ok && data && data.user) {
            const backups = Array.isArray(data.backup_codes) ? data.backup_codes : [];
            if (backups.length) {
              cardEl.innerHTML = `
                <div style="font-size:17px;font-weight:700;color:#34d399;margin-bottom:6px;">✅ Telegram 2FA Activated!</div>
                <div style="font-size:12.5px;color:#cbd5e1;margin-bottom:10px;">Save these 8 single-use emergency backup codes offline before continuing:</div>
                <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-bottom:12px;font-family:monospace;font-weight:700;font-size:13px;">
                  ${backups.map(c => `<div style="padding:6px;border-radius:6px;background:#1e293b;border:1px solid rgba(148,163,184,0.3);text-align:center;">${esc(c)}</div>`).join("")}
                </div>
                <div style="display:flex;gap:8px;">
                  <button type="button" id="gr-tfa-s-copy" style="flex:1;padding:9px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:transparent;color:#f8fafc;cursor:pointer;font-size:12.5px;">📋 Copy Codes</button>
                  <button type="button" id="gr-tfa-s-go" style="flex:1;padding:9px;border-radius:8px;border:none;background:#10b981;color:#fff;font-weight:700;cursor:pointer;font-size:13px;">🚀 Continue →</button>
                </div>
              `;
              cardEl.querySelector("#gr-tfa-s-copy").addEventListener("click", async (ev) => {
                try { await navigator.clipboard.writeText(backups.join("\n")); ev.currentTarget.textContent = "✓ Copied"; } catch (_) {}
              });
              cardEl.querySelector("#gr-tfa-s-go").addEventListener("click", () => {
                overlay.remove();
                resolve(new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }));
              });
            } else {
              overlay.remove();
              resolve(new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }));
            }
          } else {
            showErr(data.detail || data.error || "Invalid verification code.");
            subBtn.disabled = false;
            subBtn.textContent = "✅ Verify, Activate 2FA & Sign In";
          }
        } catch (err) {
          showErr(err.message || "Network error during verification.");
          subBtn.disabled = false;
          subBtn.textContent = "✅ Verify, Activate 2FA & Sign In";
        }
      });

      overlay.querySelector("#gr-tfa-s-cancel").addEventListener("click", () => {
        overlay.remove();
        resolve(new Response(JSON.stringify({ detail: "2FA setup cancelled" }), { status: 401, headers: { "Content-Type": "application/json" } }));
      });
    });
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const resp = await origFetch(input, init);
    if (method === "POST" && (url === "/api/auth/login" || url.endsWith("/api/auth/login")) && resp.ok) {
      const cloned = resp.clone();
      const data = await cloned.json().catch(() => null);
      if (data && data.requires_2fa) {
        return await showTelegram2FAModal(data);
      }
      if (data && data.requires_2fa_setup) {
        return await showTelegram2FASetupModal(data);
      }
    }
    return resp;
  };
})();
