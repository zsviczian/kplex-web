/** Materialize the exact K-Plex source package and reader files into one build input. */
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, readdir, writeFile} from "node:fs/promises";
import {dirname, join, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const reader = fileURLToPath(new URL("../", import.meta.url));
const read = (root, path) => readFile(join(root, path));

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

/** Stage a content-addressed input so old files cannot satisfy imports in a newer build. */
export async function prepareWebInput() {
  const pin = JSON.parse((await read(reader, "shared-source.json")).toString());
  const source = process.env.KPLEX_SHARED_SOURCE ? resolve(process.env.KPLEX_SHARED_SOURCE) : await checkout(pin);
  const inventory = JSON.parse((await read(source, "packages/web-shared/files.json")).toString());
  const metadata = JSON.parse((await read(source, "packages/web-shared/package.json")).toString());
  if (metadata.name !== "@zsviczian/kplex-web-shared" || !Array.isArray(inventory) || new Set(inventory).size !== inventory.length) {
    throw new Error("Invalid shared source package");
  }
  const allowed = /^(?:src\/(?:core|lang|ui\/(?:features|components))\/[\w./-]+\.tsx?|src\/application\/publish\/runtimePack\.ts|scripts\/compact-localization\.mjs|styles\.css|LICENSE)$/;
  if (inventory.some(path => typeof path !== "string" || !allowed.test(path) || path.split("/").includes(".."))) {
    throw new Error("Shared source package contains a nonportable path");
  }
  const entries = await Promise.all([
    ...inventory.map(async path => [path, await read(source, path)]),
    ...(await readdir(join(reader, "src/web"), {withFileTypes: true})).map(async entry => {
      if (!entry.isFile()) throw new Error("Expected an ordinary reader source file");
      const path = `src/web/${entry.name}`;
      return [path, await read(reader, path)];
    }),
  ]);
  const sharedRevision = git(source, "rev-parse", "HEAD");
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
  const {version} = JSON.parse((await read(source, "manifest.json")).toString());
  return {input, version, sharedRevision, relativeInput: relative(reader, input).replaceAll("\\", "/")};
}
