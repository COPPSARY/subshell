#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

class IconRenderError extends Schema.TaggedError<IconRenderError>()("IconRenderError", {
  size: Schema.Number,
  cause: Schema.Defect(),
}) {}

class IconAssetsStaleError extends Schema.TaggedError<IconAssetsStaleError>()(
  "IconAssetsStaleError",
  { paths: Schema.Array(Schema.String) },
) {}

const variants = [
  {
    background: "#347FF8",
    pngs: [
      [1024, BRAND_ASSET_PATHS.developmentIosIconPng],
      [1024, BRAND_ASSET_PATHS.developmentUniversalIconPng],
      [1024, BRAND_ASSET_PATHS.developmentDesktopIconPng],
      [16, BRAND_ASSET_PATHS.developmentWebFavicon16Png],
      [32, BRAND_ASSET_PATHS.developmentWebFavicon32Png],
      [180, BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng],
      [192, BRAND_ASSET_PATHS.developmentWebIcon192Png],
      [512, BRAND_ASSET_PATHS.developmentWebIcon512Png],
    ],
    icos: [BRAND_ASSET_PATHS.developmentWindowsIconIco, BRAND_ASSET_PATHS.developmentWebFaviconIco],
  },
  {
    background: "#111533",
    pngs: [
      [1024, BRAND_ASSET_PATHS.nightlyIosIconPng],
      [1024, BRAND_ASSET_PATHS.nightlyMacIconPng],
      [1024, BRAND_ASSET_PATHS.nightlyLinuxIconPng],
      [16, BRAND_ASSET_PATHS.nightlyWebFavicon16Png],
      [32, BRAND_ASSET_PATHS.nightlyWebFavicon32Png],
      [180, BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng],
      [192, BRAND_ASSET_PATHS.nightlyWebIcon192Png],
      [512, BRAND_ASSET_PATHS.nightlyWebIcon512Png],
    ],
    icos: [BRAND_ASSET_PATHS.nightlyWindowsIconIco, BRAND_ASSET_PATHS.nightlyWebFaviconIco],
  },
  {
    background: "#0b0b0d",
    pngs: [
      [1024, BRAND_ASSET_PATHS.productionIosIconPng],
      [1024, BRAND_ASSET_PATHS.productionMacIconPng],
      [1024, BRAND_ASSET_PATHS.productionLinuxIconPng],
      [16, BRAND_ASSET_PATHS.productionWebFavicon16Png],
      [32, BRAND_ASSET_PATHS.productionWebFavicon32Png],
      [180, BRAND_ASSET_PATHS.productionWebAppleTouchIconPng],
      [192, BRAND_ASSET_PATHS.productionWebIcon192Png],
      [512, BRAND_ASSET_PATHS.productionWebIcon512Png],
    ],
    icos: [BRAND_ASSET_PATHS.productionWindowsIconIco, BRAND_ASSET_PATHS.productionWebFaviconIco],
  },
] as const;

export const exportBrandIcons = Effect.fn("exportBrandIcons")(function* (checkOnly: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "..");
  const source = yield* fs.readFileString(path.join(root, "assets/subshell/icon.svg"));
  const generated = new Map<string, Buffer>();
  const mark = source
    .replace(/^\s*<rect[^>]*\/>\r?\n/gm, "")
    .replace("<svg ", '<svg width="128" height="128" ');
  for (const variant of ["dev", "nightly", "prod"]) {
    generated.set(`assets/${variant}/app-icon.icon/Assets/text.svg`, Buffer.from(mark));
  }
  generated.set("apps/mobile-nitro/ios/ReactNitro/AppIcon.icon/Assets/text.svg", Buffer.from(mark));
  generated.set("assets/prod/logo.svg", Buffer.from(source));

  for (const variant of variants) {
    const svg = Buffer.from(source.replace("#0b0b0d", variant.background));
    const render = (size: number) =>
      Effect.tryPromise({
        try: () => sharp(svg, { density: 192 }).resize(size, size).png().toBuffer(),
        catch: (cause) => new IconRenderError({ size, cause }),
      });
    for (const [size, target] of variant.pngs) {
      generated.set(target, yield* render(size));
    }
    const images = yield* Effect.forEach(WINDOWS_ICON_SIZES, (size) =>
      render(size).pipe(Effect.map((contents) => ({ size, contents }))),
    );
    const ico = encodePngIco(images);
    for (const target of variant.icos) generated.set(target, ico);
  }

  for (const override of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    generated.set(override.targetRelativePath, generated.get(override.sourceRelativePath)!);
  }

  const stale: string[] = [];
  for (const [relativePath, contents] of generated) {
    const target = path.join(root, relativePath);
    if (checkOnly) {
      const current = yield* fs.readFile(target);
      if (!contents.equals(current)) stale.push(relativePath);
    } else {
      yield* fs.writeFile(target, contents);
    }
  }
  if (stale.length > 0) return yield* new IconAssetsStaleError({ paths: stale });
  yield* Console.log(
    `${checkOnly ? "Verified" : "Updated"} ${generated.size} SubShell icon assets.`,
  );
});

export const exportBrandIconsCommand = Command.make(
  "export-brand-icons",
  {
    check: Flag.Boolean("check").pipe(
      Flag.withDescription("Verify generated icon assets without modifying files."),
      Flag.withDefault(false),
    ),
  },
  ({ check }) => exportBrandIcons(check),
).pipe(Command.withDescription("Export SubShell icons from the supplied SVG artwork."));

if (import.meta.main) {
  Command.run(exportBrandIconsCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
