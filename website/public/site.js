"use strict";

const play = document.querySelector("[data-play]");
if (play) {
  const video = document.querySelector("[data-recording]");
  const poster = document.querySelector("[data-poster]");
  play.hidden = false;
  play.addEventListener("click", () => {
    video.src = video.dataset.src;
    video.hidden = false;
    poster.hidden = true;
    video.focus();
    // With an explicit click, play when supported; native controls remain available on rejection.
    video.play()?.catch(() => {});
  }, { once: true });
}

const guide = document.querySelector("[data-guide]");
if (guide && navigator.clipboard?.writeText) {
  for (const pre of guide.querySelectorAll("pre")) {
    const code = pre.querySelector("code");
    if (!code) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "copy-block";
    const button = document.createElement("button");
    button.className = "copy-code";
    button.type = "button";
    button.textContent = guide.dataset.copy;
    const status = document.createElement("span");
    status.className = "visually-hidden";
    status.role = "status";
    let reset;
    pre.before(wrapper);
    wrapper.append(button, pre, status);
    button.addEventListener("click", async () => {
      clearTimeout(reset);
      try {
        await navigator.clipboard.writeText(code.textContent.replace(/\n$/, ""));
        button.textContent = status.textContent = guide.dataset.copied;
      } catch {
        status.textContent = guide.dataset.copyError;
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      reset = setTimeout(() => { button.textContent = guide.dataset.copy; status.textContent = ""; }, 1800);
    });
  }
}

// Preserve a matching fragment when changing languages on the same page.
document.querySelector("[data-language-switch]")?.addEventListener("click", (event) => {
  if (location.hash) event.currentTarget.hash = location.hash;
  if (document.querySelector("[data-search]")) {
    const query = new URLSearchParams(location.search).get("q");
    if (query) event.currentTarget.search = new URLSearchParams({ q: query }).toString();
  }
});

const calm = matchMedia("(prefers-reduced-motion: reduce)");
if ("IntersectionObserver" in window && !calm.matches) {
  const obs = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("arrived");
      obs.unobserve(entry.target);
    }
  }, { threshold: 0.08 });
  document.querySelectorAll(".reveal").forEach((el) => obs.observe(el));
}
