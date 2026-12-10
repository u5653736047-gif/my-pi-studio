import "./styles/index.css";

import { startApp } from "./app";
import { installScrollbarProximity } from "./lib/scrollbar-proximity";

const root = document.getElementById("app");
if (!root) throw new Error("missing element: app");

installScrollbarProximity(root);

void startApp(root).catch((error) => {
  console.error(error);
});
