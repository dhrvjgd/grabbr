import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import pkg from "../package.json";

const formatWinVersion = (rawVersion: string): string => {
  const parts = rawVersion
    .split(/[^0-9]+/)
    .filter((segment) => segment.length > 0)
    .slice(0, 4)
    .map((segment) => Number.parseInt(segment, 10));
  while (parts.length < 4) {
    parts.push(0);
  }
  return parts.join(".");
};

const runResedit = (args: ReadonlyArray<string>): void => {
  const cliPath = resolve(import.meta.dir, "../node_modules/resedit-cli/dist/cli.js");
  if (!existsSync(cliPath)) {
    throw new Error(
      `resedit-cli not found at ${cliPath}. Run \`bun install\` in apps/desktop first.`,
    );
  }
  const cmd = [process.execPath, cliPath, ...args];
  const result = Bun.spawnSync(cmd, { stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) {
    throw new Error(`resedit failed (${result.exitCode}) for args: ${args.join(" ")}`);
  }
};

const main = (): void => {
  const targetOs = process.env["ELECTROBUN_OS"] ?? (process.platform === "win32" ? "win" : "");
  if (targetOs !== "win") {
    return;
  }

  const buildDir = process.env["ELECTROBUN_BUILD_DIR"];
  if (!buildDir) {
    throw new Error("ELECTROBUN_BUILD_DIR is not set");
  }

  const appName = process.env["ELECTROBUN_APP_NAME"] || "Grabbr";
  const buildEnv = process.env["ELECTROBUN_BUILD_ENV"] || "stable";
  const bundleName = buildEnv === "stable" ? appName : `${appName}-${buildEnv}`;
  const version = formatWinVersion(process.env["ELECTROBUN_APP_VERSION"] || pkg.version);
  const iconPath = resolve(import.meta.dir, "../assets/icon.ico");

  const binCandidates = [
    join(buildDir, bundleName, "bin"),
    join(buildDir, appName, "bin"),
    join(buildDir, "bin"),
    join(dirname(buildDir), bundleName, "bin"),
  ];
  const binDir = binCandidates.find((dir) => existsSync(dir));
  if (!binDir) {
    throw new Error(`Could not locate Windows bin directory under ${buildDir}`);
  }

  const targets: ReadonlyArray<{ readonly file: string; readonly iconIds: ReadonlyArray<string> }> =
    [
      { file: "bun.exe", iconIds: ["IDI_MYICON", "1"] },
      { file: "launcher.exe", iconIds: ["1"] },
    ];

  for (const target of targets) {
    const exePath = join(binDir, target.file);
    if (!existsSync(exePath)) continue;

    const iconArgs = existsSync(iconPath)
      ? target.iconIds.flatMap((id) => ["--icon", `${id},${iconPath}`])
      : [];

    runResedit([
      "--in",
      exePath,
      "--out",
      exePath,
      "--file-description",
      appName,
      "--product-name",
      appName,
      "--internal-name",
      appName,
      "--company-name",
      appName,
      "--file-version",
      version,
      "--product-version",
      version,
      ...iconArgs,
      "--ignore-signed",
    ]);
    console.log(`[postBuild] Patched Windows metadata for ${exePath}`);
  }
};

main();
