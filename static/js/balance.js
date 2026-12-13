/* The balance is not in the page. It is fetched from the server only after a correct PIN,
   shown for a short time, then hidden again (also when you switch tabs or press Back). */
(() => {
  const MASK = "₹ ••••••";
  const values = () => [...document.querySelectorAll("[data-balance-value]")];
  const buttons = () => [...document.querySelectorAll("[data-balance-toggle]")];
  let hideTimer = null, current = null;

  function hide() {
    clearTimeout(hideTimer); hideTimer = null; current = null;
    values().forEach(v => { v.textContent = MASK; });
    buttons().forEach(b => { b.textContent = "🔒 Check balance"; });
  }
  function show(text, seconds) {
    current = text;
    values().forEach(v => { v.textContent = text; });
    buttons().forEach(b => { b.textContent = "🙈 Hide"; });
    clearTimeout(hideTimer); hideTimer = setTimeout(hide, seconds * 1000);
  }

  async function verifyPin(pin) {
    let data;
    try {
      const r = await fetch("/api/balance", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json",
                   "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]').content },
        body: JSON.stringify({ pin })
      });
      data = await r.json();
    } catch (_) { return { ok: false, message: "Network problem. Try again." }; }
    if (data.redirect) { window.location.href = data.redirect; return { ok: false, fatal: true, message: data.message || "" }; }
    if (!data.ok) return { ok: false, fatal: !!data.locked, message: data.message };
    show(data.balance, data.hide_after || 30);
    return { ok: true, balance: data.balance };
  }

  // Returns the balance text after a correct PIN, or null if cancelled / locked.
  async function reveal() {
    let balance = null;
    const ok = await window.SVBPin.ask({
      title: "Check balance", hint: "Enter your PIN to view your balance",
      verify: async pin => { const r = await verifyPin(pin); if (r.ok) balance = r.balance; return r; }
    });
    return ok ? balance : null;
  }
  window.SVBBalance = { reveal, hide };

  document.addEventListener("click", e => {
    if (!e.target.closest("[data-balance-toggle]")) return;
    if (current) hide(); else reveal();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) hide(); });
  window.addEventListener("pageshow", hide);   // Back/forward cache never shows a stale balance
})();
