import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-sc";
import "./styles/index.css";

import { startApp } from "./app";
import { installScrollbarProximity } from "./lib/scrollbar-proximity";
import { installOverflowTooltip } from "./lib/typography";

const root = document.getElementById("app");
if (!root) throw new Error("missing element: app");

installScrollbarProximity(root);
installOverflowTooltip(root);

void startApp(root).catch((error) => {
  console.error(error);
});
