# Studio guide

[Home](../README.md) · [Dataset formats](DATASETS.md) · [Agent reference](MCP.md)

## Review a dataset

Open **Studio → Dataset doctor**. The first number counts classes shared between approved training and validation images. The denominator counts classes with training examples. Each image contributes at most one count per class. Examine classes with only one validation image before trusting their metrics.

**Preview split changes** proposes up to six swaps of equally sized, fully approved groups. It excludes test, pending and mixed groups. It preserves the original two-image minimum wherever a class already had two examples. The search is bounded and may miss a better combination. Applying the revision creates a checkpoint. Review near duplicates separately. Color and difference hashes can confuse similar backgrounds.

**Review queue** ranks up to 100 pending images outside test by model disagreement, uncertainty near 0.5 and visual diversity. Use **Search by meaning** for free-text CLIP ranking. The first search downloads about 338 MiB of weights and caches embeddings by image digest in SQLite. Large projects may need more than one request to populate the cache. Neither ranking changes a label.

Batch approval retains saved boxes. Unaccepted predictions stay separate. An approved image without boxes becomes a negative example. Checkpoints include the class list, boxes, approval and splits. Restore creates a project using the same image content. Predictions, jobs and model weights stay with their original project. Use full directory backups to preserve all history.

## Video and masks

Import MP4, MOV or AVI clips up to 160 MiB and select a time interval. Video decoding depends on installed codecs. Every clip is grouped by content. Identical frames already present in the project keep their original group. Select a reference with saved boxes. Tracking looks for matching patches in nearby positions on later frames, so check occlusion and fast camera changes. YOLOE accepts up to 100 reference boxes. The two methods create prediction layers for review.

Select a saved box in **Label**. Click vertices or trace a polygon, place keypoints or choose **Trace object**. GrabCut uses local colors. SAM 2.1 Tiny downloads on first use. SAM 3 requires your own trusted `data/models/assist/sam3.pt` and compatible runtime. YOLOE downloads official weights on first use. Segmentation returns a single contour clipped to the selected box. Adjust the box or trace manually when boundaries are ambiguous.

**Dataset → Export dataset** offers specialized ZIPs. The detection bundle keeps YOLO detection labels and writes contours and visible points to COCO. YOLO Segment requires a polygon for each object. OBB requires four corners in perimeter order. Classification derives one class per approved image and writes split folders plus `classes.json`. Mixed or empty images are rejected in classification mode. COCO import supports one simple polygon per instance and visible points. Multi-part masks, RLE and keypoint skeletons are outside the current format. The built-in training flow trains detectors. Use an appropriate external trainer for specialized ZIPs.

## Training and delivery

The local plan uses rules to select a quick one-epoch check, a standard 30-epoch baseline or higher resolution and tiling for small objects. Review pending labels and class coverage first. **Save version & train** verifies the exact preview, checkpoints the dataset and queues the approved images. **Train both** compares two detector families on one snapshot. Neither action approves suggestions, spends provider credits or transfers data to Colab.

Use **Activity** for training curves, weights and run comparison. **Validation errors** matches the latest prediction from each source on each approved validation image at IoU 0.5. Only images processed by that source are scored. A missing prediction layer differs from a successful prediction with zero boxes. Run each candidate on the same images before comparing scores.

**Model delivery** can run tiled inference over a selection or benchmark a CPU with one warmup. Latency includes input decoding, prediction and postprocessing. Export to ONNX, TorchScript, Core ML on macOS, or TensorRT on a compatible NVIDIA host with TensorRT installed. Each ZIP contains a model and a manifest with the source fingerprint. Conversion logs stay in the job directory. Use only weights you trust.

## Local and browser workspaces

The self-hosted service stores the database and model files under its data directory. The isolated browser edition supports class counts, local video sampling, manual shapes, checkpoint copies, batch approval and dataset export in IndexedDB. Browser capabilities depend on codecs and storage limits. Back up browser projects before clearing site data. Local model execution and the MCP server require the self-hosted edition.
