import "./file-image-view.css";

import {
  clampImageView,
  fitImageView,
  panImageView,
  zoomImageView,
  type ImagePoint,
  type ImageSize,
  type ImageView,
} from "../../state/image-view";

export type FileImageViewOptions = {
  src: string;
  alt: string;
};

export type FileImageView = {
  element: HTMLElement;
  setSource(src: string): void;
  destroy(): void;
};

const zoomStep = 1.25;
/** A wheel notch of 100 pixels zooms by about 16%. */
const wheelScale = 0.0015;
const fallbackSize: ImageSize = { width: 300, height: 150 };

function createTextButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "file-image-view-button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

/** A picture that fills its tab and zooms around the cursor. */
export function createFileImageView(options: FileImageViewOptions): FileImageView {
  const element = document.createElement("div");
  element.className = "file-image-view";

  const toolbar = document.createElement("div");
  toolbar.className = "file-image-view-toolbar";
  const zoomOut = createTextButton("缩小", () => zoomBy(1 / zoomStep));
  const zoomIn = createTextButton("放大", () => zoomBy(zoomStep));
  const fit = createTextButton("适应窗口", () => applyFit());
  const readout = document.createElement("span");
  readout.className = "file-image-view-zoom";
  toolbar.append(zoomOut, zoomIn, fit, readout);

  const viewport = document.createElement("div");
  viewport.className = "file-image-view-viewport";
  const image = document.createElement("img");
  image.className = "file-image-view-image";
  image.alt = options.alt;
  image.draggable = false;
  const message = document.createElement("p");
  message.className = "file-image-view-message";
  message.textContent = "无法显示图片。";
  message.hidden = true;
  viewport.append(image, message);

  element.append(toolbar, viewport);

  let view: ImageView = { scale: 1, x: 0, y: 0 };
  let natural: ImageSize = fallbackSize;
  /** True while the picture still sits at its fit size. */
  let fitted = true;
  let drag: { pointerId: number; x: number; y: number } | null = null;

  const controller = new AbortController();
  const signal = controller.signal;
  const observer = new ResizeObserver(() => resize());

  function viewportSize(): ImageSize {
    return { width: viewport.clientWidth, height: viewport.clientHeight };
  }

  function apply(): void {
    image.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    readout.textContent = `${Math.round(view.scale * 100)}%`;
  }

  function applyFit(): void {
    fitted = true;
    view = fitImageView(natural, viewportSize());
    apply();
  }

  function zoomAt(point: ImagePoint, nextScale: number): void {
    const size = viewportSize();
    if (size.width <= 0 || size.height <= 0) return;
    view = zoomImageView(view, natural, size, point, nextScale);
    fitted = false;
    apply();
  }

  function zoomBy(factor: number): void {
    const size = viewportSize();
    zoomAt({ x: size.width / 2, y: size.height / 2 }, view.scale * factor);
  }

  function resize(): void {
    const size = viewportSize();
    // A detached viewport reports 0×0. Wait until it has a size.
    if (size.width <= 0 || size.height <= 0) return;
    view = fitted ? fitImageView(natural, size) : clampImageView(view, natural, size);
    apply();
  }

  function setSource(src: string): void {
    if (src === image.getAttribute("src")) return;
    image.src = src;
  }

  image.addEventListener(
    "load",
    () => {
      natural = {
        width: image.naturalWidth || fallbackSize.width,
        height: image.naturalHeight || fallbackSize.height,
      };
      image.hidden = false;
      message.hidden = true;
      applyFit();
    },
    { signal },
  );

  image.addEventListener(
    "error",
    () => {
      image.hidden = true;
      message.hidden = false;
    },
    { signal },
  );

  viewport.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      zoomAt(
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        view.scale * Math.exp(-event.deltaY * wheelScale),
      );
    },
    { passive: false, signal },
  );

  viewport.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      viewport.setPointerCapture(event.pointerId);
      viewport.classList.add("file-image-view-panning");
      event.preventDefault();
    },
    { signal },
  );

  viewport.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const size = viewportSize();
      if (size.width <= 0 || size.height <= 0) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      view = panImageView(view, natural, size, dx, dy);
      fitted = false;
      apply();
    },
    { signal },
  );

  function endDrag(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = null;
    viewport.classList.remove("file-image-view-panning");
    if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
  }

  viewport.addEventListener("pointerup", endDrag, { signal });
  viewport.addEventListener("pointercancel", endDrag, { signal });
  viewport.addEventListener("dblclick", () => applyFit(), { signal });

  observer.observe(viewport);
  setSource(options.src);
  apply();

  return {
    element,
    setSource,
    destroy(): void {
      observer.disconnect();
      controller.abort();
    },
  };
}
