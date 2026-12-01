import "./styles/index.css";

import { startApp } from "./app";

const root = document.getElementById("app");
if (!root) throw new Error("missing element: app");

void startApp(root).catch((error) => {
  console.error(error);
});
