document.addEventListener("click", function (event) {
  const button = event.target.closest("[data-confirm]");
  if (button && !window.confirm(button.dataset.confirm)) {
    event.preventDefault();
  }
  if (event.target.closest("[data-nav-toggle]")) {
    document.querySelector(".nav-links")?.classList.toggle("open");
  }
});

// Auto-logout when idle (the server enforces the same limit; this just does it on time).
(() => {
  const body = document.body;
  if (!body || body.dataset.auth !== "1") return;
  const limit = (parseInt(body.dataset.idle, 10) || 300) * 1000;
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { window.location.href = "/logout"; }, limit); };
  ["click", "keydown", "touchstart", "mousemove", "scroll"].forEach(e =>
    document.addEventListener(e, arm, { passive: true }));
  arm();
})();
