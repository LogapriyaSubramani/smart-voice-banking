/* GPay-style PIN entry: dots + on-screen keypad. Used by the payment form and the balance popup. */
(() => {
  const LEN = 6;

  function buildKeypad(host, onKey) {
    host.innerHTML = "";
    ["1","2","3","4","5","6","7","8","9","","0","⌫"].forEach(k => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "pin-key"; b.textContent = k;
      b.setAttribute("aria-label", k === "⌫" ? "Backspace" : (k || "blank")); if (!k) b.setAttribute("aria-hidden", "true");
      if (!k) { b.disabled = true; b.classList.add("blank"); }
      b.addEventListener("click", () => onKey(k));
      host.appendChild(b);
    });
  }

  function bind(input, dotsHost, keysHost, onFull) {
    const dots = dotsHost ? [...dotsHost.children] : [];
    const paint = () => dots.forEach((d, i) => d.classList.toggle("on", i < input.value.length));
    const set = v => { input.value = v.replace(/\D/g, "").slice(0, LEN); paint(); if (input.value.length === LEN) onFull(); };
    input.addEventListener("input", () => set(input.value));
    if (keysHost) buildKeypad(keysHost, k => set(k === "⌫" ? input.value.slice(0, -1) : input.value + k));
    paint();
    return { clear() { input.value = ""; paint(); } };
  }

  // 1) Plain forms: <form data-pinpad> ... submits itself when 6 digits are in.
  document.querySelectorAll("form[data-pinpad]").forEach(form => {
    const input = form.querySelector(".pin-input");
    bind(input, form.querySelector("[data-pin-dots]"), form.querySelector("[data-pin-keys]"),
         () => form.requestSubmit());
    input.focus();
  });

  // 2) Popup: SVBPin.ask({title, hint, verify}) -> resolves true when verify() says ok, false if cancelled.
  window.SVBPin = {
    ask({ title, hint, verify }) {
      return new Promise(resolve => {
        const wrap = document.createElement("div");
        wrap.className = "pin-modal"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-label", title || "Enter PIN");
        wrap.innerHTML = `<div class="pin-card"><h2></h2><p class="muted pin-hint"></p>
          <div class="pin-dots" data-pin-dots aria-hidden="true">${"<i></i>".repeat(LEN)}</div>
          <input class="pin-input" type="password" inputmode="numeric" maxlength="${LEN}" autocomplete="off" aria-label="PIN">
          <p class="pin-error" role="alert"></p><div class="pin-keys" data-pin-keys></div>
          <button type="button" class="btn btn-ghost full pin-cancel">Cancel</button></div>`;
        wrap.querySelector("h2").textContent = title || "Enter PIN";
        wrap.querySelector(".pin-hint").textContent = hint || "Enter your 6-digit PIN";
        document.body.appendChild(wrap);
        const input = wrap.querySelector(".pin-input"), err = wrap.querySelector(".pin-error");
        let busy = false;
        const close = ok => { wrap.remove(); resolve(ok); };
        const pad = bind(input, wrap.querySelector("[data-pin-dots]"), wrap.querySelector("[data-pin-keys]"), async () => {
          if (busy) return; busy = true; err.textContent = "";
          const pin = input.value;
          const res = await verify(pin);
          busy = false;
          if (res.ok) { pad.clear(); close(true); }
          else if (res.fatal) { err.textContent = res.message; if (window.SVBVoice) window.SVBVoice.speak(res.message); pad.clear(); setTimeout(() => close(false), 2200); }
          else { err.textContent = res.message; if (window.SVBVoice) window.SVBVoice.speak(res.message); pad.clear(); input.focus(); }
        });
        wrap.querySelector(".pin-cancel").addEventListener("click", () => close(false));
        wrap.addEventListener("keydown", e => { if (e.key === "Escape") close(false); });
        input.focus();
      });
    }
  };
})();
