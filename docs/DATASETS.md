# Build and review a dataset

[Model connections](PROVIDERS.md) · [Training](TRAINING.md) · [Project backups](SETUP.md#backups)

## Define the classes

Create a project with one class per line. Put the name to export first, followed by any aliases a model might return.

```text
Pedestrian=person
Vehicle=car=truck
Bicycle=bike
```

Aliases are case-insensitive and must be unique. For a stable class index, add new classes at the end and keep existing names in order. A lower confidence threshold cannot teach a pretrained detector a new category. For an unfamiliar object, draw the first boxes yourself or use a vision model that can recognize it.

## Bring in images

Upload still JPEG, PNG or WebP images up to 32 MiB and 36 megapixels each. Cota applies EXIF orientation, converts the working copy to RGB JPEG and strips metadata. It detects identical normalized images within the project. It can still miss near-duplicates.

Use a source group for each flight, video, burst or scene. Related frames belong in the same split. A photo without a group counts as a separate unit. By default, every ten new units contribute seven to training, two to validation and one to test.

### Import annotations

Open **Dataset → Import ZIP**. Use orientation-corrected images and matching class names or aliases. Cota accepts up to 160 MiB compressed, 512 MiB extracted and 5,000 entries. Imported annotations start as drafts. Existing duplicate images keep their boxes and review status.

- **YOLO** pairs files like `images/train/frame.jpg` and `labels/train/frame.txt`. Include `classes.txt` or a simple `names` list or numbered mapping in `data.yaml`. Without a list, Cota uses project order. Each detection has five fields. Use empty label files for negative examples.
- **COCO** needs the referenced images and detection JSON with `images`, `categories` and `annotations`. Check image dimensions, paths and category names before import.

## Review a frame

![Reviewing model suggestions in the editor](editor.png)

Run **Auto-label** on a small batch first. Use [agreement and confidence filters](PROVIDERS.md#compare-suggestions) to select candidates. Dismissing a suggestion hides it in the current view. It leaves the original prediction available for comparison.

Press **H** to check the image without suggestions. Add missing boxes, remove false positives and adjust the corners. Choose **Save draft** if you are unsure. Confirm an empty image only after checking that no project class is present.

| Shortcut | Action |
| --- | --- |
| `⌘/Ctrl K` · `?` | Find a command or show the shortcut guide |
| `B` · `Esc` | Draw a box or return to selection |
| `1–9` | Change the selected box’s class or the next drawing class |
| Arrow keys · `Shift` | Move a selection by 1 px or 10 px. Left and right change images without a selection. |
| `⌘/Ctrl D` · `Delete` | Duplicate or remove the selected box |
| `⌘/Ctrl Z` · `⌘/Ctrl Shift Z` | Undo or redo |
| `⌘/Ctrl S` · `Enter` | Save a draft or approve and continue |

## Check the split

Use **Dataset → Split dataset** to preview a new allocation. Percentages must total 100 and include training and validation. Cota assigns whole groups, so exact percentages may vary. Changing a single image’s split moves its group, including any pending siblings.

Review scarce classes, tiny boxes, duplicate boxes and concentration near the center or edges. Keep entire locations or dates aside for final evaluation. Repeated views of the same scene in multiple splits can make performance look better than it is.

## Export approved images

| Format | Import | Export | Bounding box convention |
| --- | --- | --- | --- |
| YOLO | Yes | Yes | Normalized center x, center y, width, height |
| COCO | Yes | Yes | Top-left x, y, width, height in pixels |
| Pascal VOC | — | Yes | One-based inclusive pixel corners |
| CSV | — | Yes | Zero-based pixel corners with optional prediction reference |

Each dataset ZIP includes approved images, `manifest.json` and `sources.csv`. Check file names, groups and metadata before sharing. Keep original permissions and credits alongside the ZIP. To move drafts and review state, use a [project backup](SETUP.md#backups).

## Image library and provenance

**CC0 library** sends the query to the selected catalog. Review the source record for every image you plan to use. Filtering can reduce the number of results.

- [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia) searches use [Openverse](https://openverse.org/). When Openverse times out, returns an error or limits requests, Cota searches the Commons CC-Zero category for filenames starting with your query. The studio shows a notice when this narrower search is active. It checks filenames and category tags for sensitive content, but direct results lack Openverse’s mature-content filter. Cota checks the Commons license fields, listed restrictions, host, dimensions and file revision. It compares the downloaded file with the published checksum.
- [The Met Open Access](https://www.metmuseum.org/hubs/open-access) results come from the [museum API](https://metmuseum.github.io/). Cota checks the public domain flag, image host and current record at import time.

Cota records available source URLs, provider, title, author, license, retrieval time and original checksum. The export links this information to the normalized image. For local files and annotation ZIPs, preserve the source records yourself. Cota does not infer a license from an upload.

Check the [CC0 dedication](https://creativecommons.org/publicdomain/zero/1.0/), the source record and any permissions relevant to identifiable people, trademarks or third-party material. Review the provider’s terms separately before uploading images to a remote model.
