# Train and evaluate a YOLO detector

[Prepare images](DATASETS.md) · [Connect models](PROVIDERS.md) · [Open the Colab notebook](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb)

## First local run

1. Choose **Create sample** in Projects. Cota generates 60 scenes with circles, triangles, squares and stars. The split contains 42 training images, 12 validation images and 6 test images.
2. Open **Dataset → Train YOLO**. For a short CPU run, choose `yolo26n.pt`, 128 px, batch 8 and one epoch. For a longer exercise on the same small sample, try 36 epochs. Starting weights download on first use.
3. Select **Start training**. Follow progress in **Activity**. Cota freezes the approved dataset when you submit the job. Later edits apply to later runs.
4. Download **Model and metrics** or the weights alone. Successful local and direct Colab runs also make `cota-N.pt` available in **Auto-label**.

![Validation and test metrics for a generated dataset](training.png)

The sample checks that the pipeline works. To measure performance on photographs, reserve independent images from the settings where you will use the detector.

## Plan a real experiment

Define edge cases before labeling. For example, when detecting tree crowns from a drone, decide whether to count dead trees, shrubs and crowns clipped by the frame. Collect different cameras, lighting, seasons and flight heights. Include empty scenes and objects easily confused with the target.

Approve at least one positive image in both training and validation. Use the dataset panel to check each class. If you enable final evaluation, the test split needs a positive example too. Keep this split out of routine tuning.

| Setting | Starting point | When to change it |
| --- | --- | --- |
| Weights | YOLO26n or YOLO11n | Compare with trusted compatible detection weights from a previous run. |
| Image size | 640 px | Try 960 px if small objects disappear. Higher resolutions need more memory. |
| Batch | 2 on a constrained host | Increase until throughput stops improving or memory becomes tight. |
| Device | CPU | Select MPS on supported Apple Silicon or CUDA device 0 with a compatible NVIDIA installation. |
| Epochs and patience | 30 and 20 | Use validation trends to choose a longer run. Zero patience disables early stopping. |
| Mosaic and horizontal flip | Probabilities from 0 to 1 | Disable transforms that change the meaning of an object. |
| Seed | Keep it fixed across runs | Record changes in hardware, data and settings alongside the seed. |

Local runs store a dataset snapshot, parameters, training log and available metrics in `data/runs/N/`. The dataset version depends on class names, image contents, splits and boxes. The local configuration records the starting checkpoint digest.

## Read results

**Precision** measures the fraction of detections that are correct. **Recall** measures the fraction of target objects found. A large gap between mAP50 and mAP50–95 can signal loose boxes. Check the per-class table and missed examples before drawing conclusions.

Choose **Activity → Compare runs** when two runs have finished. The difference column subtracts the first result from the second. Compare runs using the same validation split and protocol. Evaluate the held-out test set after choosing a model.

## Run inference outside Cota

Place your own trusted `best.pt` and `example.jpg` in the working directory. Run this with the Python environment used by Cota. Only load checkpoints you trust because loading a model file can execute code.

```python
from ultralytics import YOLO

result = YOLO("best.pt").predict("example.jpg", conf=0.25, save=False)[0]
for box in result.boxes:
    label = result.names[int(box.cls.item())]
    print(label, float(box.conf.item()), box.xyxy[0].tolist())
```

## Google Colab

Both paths send approved images, including reserved splits, class names, labels and training settings to Google. Check permissions, account quota and available compute first. Use official YOLO26n or YOLO11n starting weights. Cota omits provider credentials, original filenames, groups and pending images from the training package.

### Notebook

1. In **Dataset → Train YOLO → Google Colab**, choose **Google notebook · manual ZIP** and **Prepare Colab ZIP**.
2. Open the [notebook](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb), choose a runtime, run the cells in order and select the ZIP. The notebook accepts up to 512 MiB extracted and 10,000 entries.
3. Download the result before closing the session. In the original project, choose **Activity → Import results**. Cota checks the project and classes. The browser keeps only its latest report. Keep your ZIP for the weights and CSV.

To reuse your own notebook weights, put the trusted checkpoint under a distinct filename in the workspace’s `models/` directory. The report importer does not execute the checkpoint.

### Direct connection

Cota looks for the optional [Google Colab CLI](https://github.com/googlecolab/google-colab-cli) in `PATH` and `~/.local/bin`. Use **Settings → Connections → Connect Colab** and complete Google sign-in. Use **Refresh Colab** to check access without allocating a runtime. Disconnect signs the shared CLI out on this computer. If the CLI is detected, choose Colab CPU or NVIDIA T4 in **Connection method**. Authorize the transfer and compute for that run. Direct uploads support datasets up to 1 GiB. Cota transfers large files in parts, checks the requested T4 on the VM and shows validation metrics in Activity after each epoch. For YOLO26x, start with a small batch (2–4 at 640 px) and reduce it for dense scenes. The T4 uses mixed precision. The manual notebook has its own model selection.

If a Colab session is interrupted and you have a trusted training checkpoint, stage the matching Ultralytics `last.pt`, `best.pt` and `results.csv` in `data/runs/<failed-job-id>/checkpoint/` on the host. The last checkpoint must include the optimizer and the CSV must end on that same epoch. Only use files you saved from that run. Call `cota_train` with the original project, settings and consent and add `resume` with the failed job ID to `options`. The new job verifies the dataset version and settings, transfers the checkpoint separately (up to 1 GiB), and preserves the earlier curve. Cota does not automatically keep remote checkpoints if the VM disappears.

Keep Cota running. It retrieves the model and metrics and requests shutdown of the runtime after completion, cancellation or failure. After an interruption, check `colab sessions`. If the specific session listed in Activity is still running, use `colab stop -s SESSION_NAME` with its exact name.

The direct workflow has been exercised on CPU and T4. T4 tests included 126 COCO128 photos and a separate four-class synthetic set of 231 images. These are integration checks. COCO pretraining and the small evaluation sets limit what those runs can tell you about accuracy on new data.
