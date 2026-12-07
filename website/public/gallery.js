const gallery = document.querySelector("[data-gallery]");

if (gallery) {
  const controls = gallery.querySelector(".showcase-options");
  const buttons = [...controls.querySelectorAll("[data-select-slide]")];
  const slides = [...gallery.querySelectorAll("[data-slide]")];
  const original = gallery.querySelector("[data-original]");

  buttons.forEach((button, selected) => {
    button.addEventListener("click", () => {
      buttons.forEach((option, index) => option.setAttribute("aria-pressed", String(index === selected)));
      slides.forEach((slide, index) => { slide.hidden = index !== selected; });
      original.href = slides[selected].href;
    });
  });

  controls.hidden = false;
}
