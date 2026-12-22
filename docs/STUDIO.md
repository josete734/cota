# Studio guide

[Home](../README.md) · [Dataset formats](DATASETS.md) · [Agent reference](MCP.md)

## Review a dataset

Open **Studio → Dataset doctor**. The first number counts classes shared between approved training and validation images. The denominator counts classes with training examples. Each image contributes at most one count per class. Examine classes with only one validation image before trusting their metrics.

**Preview split changes** proposes up to six swaps of equally sized, fully approved groups. It excludes test, pending and mixed groups. It preserves the original two-image minimum wherever a class already had two examples. The search is bounded and may miss a better combination. Applying it saves a version first. Review near duplicates separately. Color and difference hashes can confuse similar backgrounds.

In **Review queue**, **Prioritize uncertain images** ranks up to 100 pending images outside test by model disagreement, uncertainty near 0.5 and visual diversity. Use **Search by meaning** for free-text CLIP ranking. The first search downloads about 338 MiB of weights and caches embeddings by image digest in SQLite. Large projects may need more than one request to populate the cache. Neither ranking changes a label.

Select up to 200 images to approve, reopen or delete them together. Approval retains saved boxes and leaves unaccepted predictions separate. An approved image without boxes becomes a negative example.

## Versions

A version keeps the class list, images, boxes, approvals and splits. Save one with a name in **Versions**. Cota also saves one before a batch review, a new split, a deletion or a planned training run. **Compare** lists what changed since then. **Restore as copy** creates a project with the same images, including deleted ones, and leaves the original untouched. Predictions, jobs and model weights stay with their original project. Copy the whole [data folder](SETUP.md#backups) to preserve all history.

## Video and masks

Import MP4, MOV or AVI clips up to 4 GiB and select a time interval. Video decoding depends on installed codecs. Set **Minimum visual change** to drop samples similar to the last retained frame. The threshold measures the mean channel difference on a 48 × 32 preview. Zero keeps all samples. Every clip is grouped by content. Identical frames already present in the project keep their original group. Select a reference with saved boxes. Tracking looks for matching patches in nearby positions on later frames, so check occlusion and fast camera changes. YOLOE accepts up to 100 reference boxes. The two methods create prediction layers for review.

Select a saved box in **Label**. Click vertices or trace a polygon, place keypoints or choose **Trace object**. GrabCut uses local colors. SAM 2.1 Tiny downloads on first use. SAM 3 requires your own trusted `models/assist/sam3.pt` in the data folder and a compatible runtime. YOLOE downloads official weights on first use. Segmentation returns a single contour clipped to the selected box. Adjust the box or trace manually when boundaries are ambiguous.

**Dataset → Export dataset** offers specialized ZIPs. **Detection bundle** keeps YOLO detection labels and writes contours and visible points to COCO. YOLO Segment requires a polygon for each object. OBB requires four corners in perimeter order. Classification derives one class per approved image and writes split folders plus `classes.json`. Mixed or empty images are rejected in classification mode. COCO import supports one simple polygon per instance and visible points. Multi-part masks, RLE and keypoint skeletons are outside the current format. The built-in training flow trains detectors. Use an appropriate external trainer for specialized ZIPs.

## Drone mode

Use **Studio → Drone mode** with a single north-up orthophoto. Cota reads geographic WGS84 GeoTIFFs with a scale, one tie point and pixel areas. Reproject rotated or projected imagery first. For JPEG, PNG and WebP files, enter verified outer bounds in longitude and latitude order, west, south, east, north. A GPS position from a camera cannot locate a detected object. Split antimeridian crossings first.

Cota accepts up to 84 MP and 160 MiB. JPEG, PNG and WebP files show a preview of the grid before importing. A source stays in one split. Use a separate project for a different grid on the same source. Tiles at the edges retain their actual footprint. Review objects crossing tile boundaries manually.

**Download GeoJSON** writes approved boxes or outlines as polygons and reports omitted images without location metadata. Backups and manifests can contain precise coordinates. Check them before sharing.

## Training and delivery

**Experiments** turns a short objective into a local plan. Its rules select a one-epoch check, a standard 30-epoch baseline or higher resolution and tiling for small objects. Review pending labels and class coverage first. **Save version & train** verifies the exact preview, saves a version of the dataset and queues the approved images. **Train both** compares two detector families on one snapshot. Neither action approves suggestions, spends provider credits or transfers data to Colab.

Use **Activity** for training curves, weights and run comparison. **Validation errors** matches the latest prediction from each source on each approved validation image at IoU 0.5. Only images processed by that source are scored. A missing prediction layer differs from a successful prediction with zero boxes. Run each candidate on the same images before comparing scores.

**Model delivery** can run tiled inference over a selection or benchmark a CPU with one warmup. Latency includes input decoding, prediction and postprocessing. Export to ONNX, TorchScript, Core ML on macOS, or TensorRT on a compatible NVIDIA computer with TensorRT installed. ONNX and Core ML need the [optional packages](SETUP.md#optional-packages). Each ZIP contains a model and a manifest with the source fingerprint. Conversion logs stay in the job directory. Use only weights you trust.

## Model arena

In **Studio → Experiments**, pick a baseline and a challenger. The MCP operation `cota_run_arena` accepts up to four detectors. Cota freezes up to 200 approved validation images in deterministic digest order. Each model gets one warmup, the same CPU settings and the same images. No test images or saved suggestions enter the comparison.

Open **Activity → View comparison**. At a fixed confidence threshold, correct detections require the same label and IoU of at least 0.5. Each reference can match once. The report shows micro F1, precision, recall, missed objects, extra detections, model file size and median and p95 latency. The report also shows CPU milliseconds per image and the size of the detector’s loaded parameters and buffers after warmup. CPU time includes concurrent work in the service and can exceed wall time when several cores are active. Run comparisons while the service is otherwise idle. Tensor storage excludes input batches, temporary allocations and runtime overhead. A candidate is suggested only when F1 increases by at least the requested margin and meets the optional p95 limit. A one-point gain in the UI is `minGain: 0.01` in MCP. The tool leaves the active model unchanged. Check class coverage and sample size before drawing conclusions.

Inspect the frozen reference and predictions for the worst errors, up to 100 image and model pairs. **Find training examples** ranks pending training images by visual similarity to these errors, ignoring very close matches. Review them, save another version, train and rerun the comparison. If a sampled validation image changes, Cota asks you to compare again.
