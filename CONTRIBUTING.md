# Contributing to Cota

Start with the [source installation](README.md#build-from-source) and the [community code of conduct](CODE_OF_CONDUCT.md). Use one branch per change. Describe the user-visible problem, how to reproduce it and what you checked.

## Development loop

- `pnpm build` exports the Next.js interface into `out/`. Rebuild after frontend changes.
- `pnpm start` serves that interface and the API together. For an isolated workspace use `.venv/bin/python -m cota --data ./data/dev --port 4920`. Port 4919 belongs to the private bridge.
- `pnpm check` runs Biome and TypeScript. `pnpm test` runs Vitest and Python unit tests.
- `pnpm smoke` exercises real local inference, one CPU training epoch, model download and concurrent detectors. Build first and place trusted `yolo26n.pt` weights in `data/models/`. **Auto-label** with Local YOLO in the default workspace downloads them on first use.

CI runs the build and offline checks without model weights, paid providers or a Colab session. Use mock services for network behavior. For UI changes, include a screenshot using a synthetic project at desktop width and check narrow screens.

## Project conventions

- Keep code, user-facing copy, documentation and commit messages in English. Use commit subjects such as `fix(editor): preserve the selection after undo`.
- Keep provider-specific logic in [adapters](cota/providers.py). Validate class names and geometry at entry and preserve prediction provenance.
- Document coordinate units, origins, class order and empty images for each annotation format. Add round-trip tests when both directions are supported.
- For a new catalog, test missing permissions, changed revisions and upstream errors. Use fixtures you can redistribute.
- Keep imports and training changes compatible with existing workspaces. Never include a real account file, training data or model weights in a contribution.

## Release

1. Set the version in `package.json`, `cota/__init__.py`, `cloud/peer.py` and `cloud/worker.mjs`. Update the quick start and the bug report form, and add a section at the top of the [changelog](CHANGELOG.md). It becomes the release notes. `pnpm test` fails while they differ.
2. From a clean checkout, run `pnpm build`, `pnpm check`, `pnpm test` and `pnpm smoke`. Then run `.venv/bin/python .github/package_release.py --launchers`, which needs Go. It writes the studio ZIP, the four launchers and `SHA256SUMS` to `dist/`. Open one launcher with a new user folder before publishing.
3. Commit as `release(studio): vX.Y.Z` on `main`. CI repeats the checks and drafts the release with those files.
4. Sign the Mac app on a computer with the Developer ID certificate, replace its ZIP and `SHA256SUMS` in the draft, and publish it.

   ```sh
   mkdir release && cd release
   gh release download vX.Y.Z
   ditto -x -k Cota-X.Y.Z-macOS-arm64.zip .
   codesign --force --options runtime --timestamp --sign "Developer ID Application: NAME" Cota.app
   ditto -c -k --keepParent Cota.app Cota-X.Y.Z-macOS-arm64.zip
   xcrun notarytool submit Cota-X.Y.Z-macOS-arm64.zip --keychain-profile PROFILE --wait
   xcrun stapler staple Cota.app
   ditto -c -k --keepParent Cota.app Cota-X.Y.Z-macOS-arm64.zip
   shasum -a 256 *.zip > SHA256SUMS
   gh release upload vX.Y.Z Cota-X.Y.Z-macOS-arm64.zip SHA256SUMS --clobber
   gh release edit vX.Y.Z --draft=false
   ```

5. Deploy [Cota Web](cloud/README.md#deployment) from the same commit.

Contributions use the [project license](LICENSE). For sensitive issues, use [private reporting](SECURITY.md).
