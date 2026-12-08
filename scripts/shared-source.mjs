/** Materialize the exact K-Plex source package and reader files into one build input. */
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, readdir, writeFile} from "node:fs/promises";
import {dirname, join, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const reader = fileURLToPath(new URL("../", import.meta.url));
const read = (root, path) => readFile(join(root, path));
const packageName = "@zsviczian/kplex-web-shared";

/** Git arguments and the upstream URL are explicit. No local commands run from fetched code. */
function git(directory, ...args) {
  return execFileSync("git", args, {cwd: directory, encoding: "utf8", timeout: 180_000}).trim();
}

/** Fetch the locked revision for an independent reader build. */
async function checkout({repository, revision}) {
  if (repository !== "https://github.com/zsviczian/kplex.git" || !/^[0-9a-f]{40}$/.test(revision)) {
    throw new Error("Invalid K-Plex source pin");
  }
  const cached = join(reader, ".shared-source", revision);
  await mkdir(cached, {recursive: true});
  try {
    if (git(cached, "rev-parse", "--verify", "--quiet", "HEAD") === revision && git(cached, "status", "--porcelain") === "") return cached;
  } catch {
    // The source cache may be empty on a clean checkout.
  }
  git(cached, "init");
  git(cached, "fetch", "--depth=1", repository, revision);
  git(cached, "checkout", "--detach", revision);
  if (git(cached, "rev-parse", "HEAD") !== revision || git(cached, "status", "--porcelain") !== "") {
    throw new Error("K-Plex source checkout differs from its pin");
  }
  return cached;
}

/** Resolve the installed registry package, including an unpublished tarball in a local test. */
async function installedSource() {
  let manifest;
  try {
    manifest = fileURLToPath(import.meta.resolve(`${packageName}/package.json`));
  } catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND") return;
    throw error;
  }
  const root = dirname(manifest);
  const metadata = JSON.parse((await readFile(manifest, "utf8")));
  const {revision, pluginVersion} = metadata.kplexSource ?? {};
  if (!/^[0-9a-f]{40}$/.test(revision) || !/^\d+\.\d+\.\d+$/.test(pluginVersion)) {
    throw new Error("Shared npm package has invalid source metadata");
  }
  return {root, inventory: "files.json", metadata, revision, version: pluginVersion};
}

/** Build the plugin-tagged pack from the plugin's exact source tree during integration. */
async function checkoutSource() {
  const root = process.env.KPLEX_SHARED_SOURCE ? resolve(process.env.KPLEX_SHARED_SOURCE) :
    await checkout(JSON.parse((await read(reader, "shared-source.json")).toString()));
  const metadata = JSON.parse((await read(root, "packages/web-shared/package.json")).toString());
  const {version} = JSON.parse((await read(root, "manifest.json")).toString());
  return {root, inventory: "packages/web-shared/files.json", metadata, revision: git(root, "rev-parse", "HEAD"), version};
}

/** Stage a content-addressed input so old files cannot satisfy imports in a newer build. */
export async function prepareWebInput() {
  const source = process.env.KPLEX_SHARED_SOURCE ? await checkoutSource() : await installedSource() ?? await checkoutSource();
  const inventory = JSON.parse((await read(source.root, source.inventory)).toString());
  if (source.metadata.name !== packageName || !Array.isArray(inventory) || new Set(inventory).size !== inventory.length) {
    throw new Error("Invalid shared source package");
  }
  const allowed = /^(?:src\/(?:core|lang|ui\/(?:features|components))\/[\w./-]+\.tsx?|src\/application\/publish\/runtimePack\.ts|scripts\/compact-localization\.mjs|styles\.css|LICENSE)$/;
  if (inventory.some(path => typeof path !== "string" || !allowed.test(path) || path.split("/").includes(".."))) {
    throw new Error("Shared source package contains a nonportable path");
  }
  const entries = await Promise.all([
    ...inventory.map(async path => [path, await read(source.root, path)]),
    ...(await readdir(join(reader, "src/web"), {withFileTypes: true})).map(async entry => {
      if (!entry.isFile()) throw new Error("Expected an ordinary reader source file");
      const path = `src/web/${entry.name}`;
      return [path, await read(reader, path)];
    }),
  ]);
  const hash = createHash("sha256");
  for (const [path, contents] of entries.sort(([a], [b]) => a < b ? -1 : Number(a > b))) {
    hash.update(path).update("\0").update(contents).update("\0");
  }
  const input = join(reader, ".build-input", hash.digest("hex"));
  await Promise.all(entries.map(async ([path, contents]) => {
    const target = join(input, path);
    await mkdir(dirname(target), {recursive: true});
    await writeFile(target, contents);
  }));
  return {input, version: source.version, sharedRevision: source.revision, relativeInput: relative(reader, input).replaceAll("\\", "/")};
}
