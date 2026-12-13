# K-Plex Web

The standalone browser reader for [K-Plex](https://github.com/zsviczian/kplex)
publications. It renders Compass, Mind Map, published Exploration Canvases, and the
Sidecar from a static site or offline export. It has no dependency on the
Obsidian runtime.

When a publication includes named canvases, choose one under **Graph options →
Exploration Canvas**. Pan, zoom, or open a card in the Sidecar. Drag a card to move
it on its own. Shift-drag also moves directly connected cards. Hold Ctrl
(Command on Mac) and Shift while dragging to move cards up to two connections
away. Drag an edge or corner to resize a thought or an unfolded canvas-only
note. With a card focused, Shift and the arrow keys resize it from the right
or bottom edge. Use **Show published connections** to bring connected public notes into
view, or hide a card from its menu. **Reset canvas layout** restores the
published layout. Reader changes stay in memory until the page closes or
reloads. Opening another note from search or a note pin can take you back to
Compass. Browser history can return to the named canvas.

An author can include canvas-only notes at publication time. The reader shows
the formatted text, saved dimensions, fold state, and visible connections.
You can fold, unfold, move, or hide these cards during your reading session.

## Build and validate

Use the Node version in `.nvmrc`.

```sh
npm ci
npm run lint
npm run build
npm test
npm run pack:reader
```

The build fetches the exact K-Plex Git commit in `shared-source.json`.
It copies the portable files from that revision's shared source inventory,
type-checks the reader, and writes the CDN, bundled, and offline artifacts to
`dist-web/`. Set `KPLEX_SHARED_SOURCE` to an explicit local K-Plex checkout for
joint development. K-Plex's own `npm run build:web` uses that override to test
and package the reader against the current plugin source.

## Release

Update `shared-source.json` when the reader needs newer K-Plex sources. Set
the reader version and build from the clean reader revision, setting
`KPLEX_WEB_SOURCE_COMMIT` to that exact commit. Verify the resulting tarball
with the K-Plex publication browser suite before publishing it. Existing publications use
`@zsviczian/kplex-web@latest/cdn.js`. Keep that entry point and
`runtime-pack.json` compatible when promoting a release to `latest`.

The npm version identifies the reader. A GitHub plugin release can also
produce a pack named for the exact plugin tag using `KPLEX_WEB_PACK_VERSION`.
The export contract remains versioned independently from both products.

See [LICENSE](LICENSE) and the generated `LICENSES/` directory for terms
and exact corresponding source.
