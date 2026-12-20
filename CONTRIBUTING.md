# Contributing to Cota

Start with the [source installation](README.md#build-from-source) and the [community code of conduct](CODE_OF_CONDUCT.md). Use one branch per change. Describe the user-visible problem, how to reproduce it and what you checked.

## Development loop

- `pnpm build` exports the Next.js interface into `out/`. Rebuild after frontend changes.
- `pnpm start` serves that interface and the API together. For an isolated workspace use `.venv/bin/python -m cota --data ./data/dev --port 4919`.
- `pnpm check` runs Biome and TypeScript. `pnpm test` runs Vitest and Python unit tests.
- `pnpm smoke` exercises real local inference, one CPU training epoch, model download and concurrent detectors. Build first and place trusted `yolo26n.pt` weights in `data/models/`. Running **Try two photos** in the default workspace fetches them on first use.

CI runs the build and offline checks without model weights, paid providers or a Colab session. Use mock services for network behavior. For UI changes, include a screenshot using a synthetic project at desktop width and check narrow screens.

## Project conventions

- Keep code, user-facing copy, documentation and commit messages in English. Use commit subjects such as `fix(editor): preserve the selection after undo`.
- Keep provider-specific logic in [adapters](cota/providers.py). Validate class names and geometry at entry and preserve prediction provenance.
- Document coordinate units, origins, class order and empty images for each annotation format. Add round-trip tests when both directions are supported.
- For a new catalog, test missing permissions, changed revisions and upstream errors. Use fixtures you can redistribute.
- Keep imports and training changes compatible with existing workspaces. Never include a real account file, training data or model weights in a contribution.

## Release checks

Update `package.json`, `cota/__init__.py`, the quick start and [changelog](CHANGELOG.md) together. From a clean checkout, run `pnpm build`, `pnpm check`, `pnpm test` and `pnpm smoke`. Then run `.venv/bin/python .github/package_release.py`. The script packages tracked files with the built interface under `dist/` and creates `SHA256SUMS`. Verify the archive and launch it in an empty directory before publishing.

Contributions use the [project license](LICENSE). For sensitive issues, use [private reporting](SECURITY.md).
