import { defineConfig } from "mygo-cli";
import pkg from "./package.json" with { type: "json" };

const updaterPublicKey =
  process.env.MYGO_UPDATER_PUBLIC_KEY?.trim() || "OLhbpo3H6jo6l/XGny5UiCVPburEXTIDRrF8+N3mcCA=";

export default defineConfig({
  name: "MQTT Pilot",
  slug: "mqtt-pilot",
  identifier: "com.example.mqttpilot",
  version: pkg.version,
  copyright: "© 2026 MQTT Pilot Contributors",
  license: "MIT",
  icon: "resources/icon.png",
  // `mygo dev` runs devCommand and loads devUrl; `mygo build` runs
  // buildCommand and embeds frontendDist into the app.
  devUrl: "http://127.0.0.1:5173",
  devCommand: "bun run dev:web",
  buildCommand: "bun run build:web",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  out: "build",
  windows: {
    displayName: "MQTT Pilot",
    installDirName: "MQTT Pilot",
    ...(process.env.WINDOWS_CERTIFICATE_FILE
      ? { certificate: process.env.WINDOWS_CERTIFICATE_FILE }
      : {}),
  },
  macos: {
    dmgTitle: "MQTT Pilot",
    ...(process.env.MACOS_SIGNING_IDENTITY
      ? { signingIdentity: process.env.MACOS_SIGNING_IDENTITY }
      : {}),
    ...(process.env.NOTARY_KEYCHAIN
      ? {
          notarize: {
            keychainProfile: "notary",
            keychain: process.env.NOTARY_KEYCHAIN,
          },
        }
      : {}),
  },
  linux: {
    maintainer: "MQTT Pilot Maintainers <onlytl.dev@gmail.com>",
    comment: "Cross-platform desktop MQTT 5.0 / 3.1.1 client",
    categories: ["Development", "Utility"],
    command: "mqtt-pilot",
    formats: ["deb", "rpm", "pkgbuild"],
  },
  ...(updaterPublicKey
    ? {
        updates: {
          publicKey: updaterPublicKey,
          github: "onlytl/mqtt-pilot",
          changelog: "CHANGELOG.md",
        },
      }
    : {}),
});
