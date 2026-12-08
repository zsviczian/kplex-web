# K-Plex Web

The standalone browser reader for [K-Plex](https://github.com/zsviczian/kplex)
publications. It renders Compass, Mind Map, and the Sidecar from a static site
or offline export. It has no dependency on the Obsidian runtime.

## Build and validate

Use the Node version in `.nvmrc`.

```sh
npm ci
npm run lint
npm run build
npm test
npm run pack:reader
```

The build fetches the exact commit in `shared-source.json`, stages only the
files in that revision's shared source package, type-checks the reader, and
writes the CDN, bundled, and offline artifacts to `dist-web/`. Set
`KPLEX_SHARED_SOURCE` to an explicit local K-Plex checkout for joint
development. Its shared package inventory must exist. K-Plex's own
`npm run build:web` uses that checkout as the shared source so its
integration tests and release pack build against the current plugin source.

## Release

Set the npm version in `package.json` and update its lockfile. Build from
the clean reader revision, setting `KPLEX_WEB_SOURCE_COMMIT` to that exact
commit. Verify the resulting tarball with the K-Plex publication browser
suite before publishing it. Existing publications use
`@zsviczian/kplex-web@latest/cdn.js`. Keep that entry point and
`runtime-pack.json` compatible when promoting a release to `latest`.

The npm version identifies the reader. A GitHub plugin release can also
produce a pack named for the exact plugin tag using `KPLEX_WEB_PACK_VERSION`.
The export contract remains versioned independently from both products.

See [LICENSE](LICENSE) and the generated `LICENSES/` directory for terms
and exact corresponding source.
