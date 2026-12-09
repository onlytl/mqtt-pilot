(() => {
  "use strict";
  const picker = document.querySelector("[data-download-picker]");
  if (!picker) return;
  const controls = picker.querySelector("[data-download-controls]");
  const osInput = picker.querySelector("[data-download-os]");
  const archInput = picker.querySelector("[data-download-arch]");
  const notice = picker.querySelector("[data-device-note]");
  const empty = picker.querySelector("[data-download-empty]");
  const platforms = [...picker.querySelectorAll("[data-download-platform]")];
  const alternatives = [...picker.querySelectorAll("[data-download-alternatives]")];
  const assets = [...picker.querySelectorAll("[data-download-asset]")];
  if (!controls || !osInput || !archInput || !notice || !empty || !assets.length) return;
  let edited = false;
  const defaultNotice = notice.textContent;

  function apply() {
    let visible = 0;
    for (const asset of assets) {
      asset.hidden = Boolean((osInput.value && asset.dataset.os !== osInput.value) ||
        (archInput.value && asset.dataset.arch !== archInput.value));
      if (!asset.hidden) visible++;
    }
    for (const platform of platforms) {
      platform.hidden = !platform.querySelector("[data-download-asset]:not([hidden])");
    }
    for (const disclosure of alternatives) {
      disclosure.hidden = !disclosure.querySelector("[data-download-asset]:not([hidden])");
    }
    empty.hidden = visible !== 0;
  }

  async function recommend() {
    const ua = navigator.userAgent || "";
    const data = navigator.userAgentData;
    if (data?.mobile || /Android|iPad|iPhone|iPod|Mobi|CrOS/i.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return;
    const platform = data?.platform || ua;
    const os = /Windows/i.test(platform) ? "windows" : /Mac/i.test(platform) ? "macos" :
      /Linux/i.test(platform) ? "linux" : "";
    if (!os || !assets.some((asset) => asset.dataset.os === os)) return;
    // An OS suggestion never guesses an architecture from a legacy user-agent string.
    if (!edited) {
      osInput.value = os;
      notice.textContent = notice.dataset.suggestion || defaultNotice;
      apply();
    }

    try {
      const info = await data?.getHighEntropyValues?.(["architecture", "bitness", "wow64"]);
      if (!info || edited || info.bitness !== "64" || info.wow64) return;
      const arch = info.architecture === "arm" ? "arm64" :
        // Intel values reported by browsers on macOS may reflect emulation. Leave those unset.
        info.architecture === "x86" && os !== "macos" ? "x64" : "";
      if (!arch || !assets.some((asset) => asset.dataset.os === os && asset.dataset.arch === arch)) return;
      archInput.value = arch;
      apply();
    } catch {
      // If architecture information isn't available, leave the manual selector untouched.
    }
  }

  controls.addEventListener("change", () => {
    edited = true;
    notice.textContent = defaultNotice;
    apply();
  });
  controls.hidden = false;
  apply();
  recommend();
})();
