import { defineConfig } from "mygo-cli";

export default defineConfig({
  name: "Pi Studio",
  slug: "pi-studio",
  identifier: "com.github.u5653736047gif.pistudio",
  version: "0.0.10",
  // Signed updates from GitHub Releases. The repository must be public:
  // installed apps read its releases without a token. The private signing
  // key stays outside the repository, in MYGO_UPDATER_PRIVATE_KEY of CI.
  updates: {
    publicKey: "FsJTYchh72fyCPNicPGvv/u3vTFeFackPnbQlP+Y4I8=",
    github: "u5653736047-gif/my-pi-studio",
    tagPrefix: "v",
  },
  // `mygo dev` runs devCommand and loads devUrl; `mygo build` runs
  // buildCommand and embeds frontendDist into the app.
  devUrl: "http://localhost:5173",
  devCommand: "bun run dev:web",
  buildCommand: "bun run build:web",
  frontendDist: "frontend/dist",
  bindings: "frontend/src/generated/mygo.ts",
  out: "build",
  // Phones: `mygo dev -platform ios` and `-platform android` run the app on a
  // simulator, an emulator or a device (`mygo devices` lists them, and
  // `mygo doctor` tells what is missing). What devices and stores need:
  // ios: { team: "ABCDE12345", infoPlist: { NSCameraUsageDescription: "Scan receipts." } },
  // android: { keystore: "upload.jks", keyAlias: "upload", permissions: ["CAMERA"] },
});
