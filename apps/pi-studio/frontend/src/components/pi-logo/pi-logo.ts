import "./pi-logo.css";

const svgNamespace = "http://www.w3.org/2000/svg";
const piLogoPaths = [
  { d: "M165.29 165.29H517.36V400H400V282.65H165.29Z", fill: "#F09082" },
  { d: "M165.29 282.65H282.65V400H400V517.36H282.65V634.72H165.29Z", fill: "#4D9ABF" },
  { d: "M517.36 400H634.72V634.72H517.36Z", fill: "#F1BE58" },
] as const;

export function createPiLogo(): SVGSVGElement {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 800 800");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("pi-logo");
  for (const part of piLogoPaths) {
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", part.d);
    path.setAttribute("fill", part.fill);
    svg.append(path);
  }
  return svg;
}
