const PORTRAIT_IMAGE_CLASS = "is-portrait";

/** @param {HTMLImageElement} img */
function classify(img) {
  img.classList.toggle(PORTRAIT_IMAGE_CLASS, img.naturalHeight > img.naturalWidth);
}

/** @param {import("./app-context.js").Ctx} ctx */
export function createImageFit(ctx) {
  const { els } = ctx;

  /** @returns {void} */
  function decorate() {
    for (const img of els.preview.querySelectorAll("img")) {
      if (img.complete) classify(img);
    }
  }

  /** @returns {void} */
  function wire() {
    els.preview.addEventListener(
      "load",
      (ev) => {
        const target = ev.target;
        if (target instanceof HTMLElement && target.tagName === "IMG") {
          classify(/** @type {HTMLImageElement} */ (target));
        }
      },
      true,
    );
  }

  return { decorate, wire };
}
