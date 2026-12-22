# Train and evaluate a YOLO detector

[Prepare images](DATASETS.md) · [Connect models](PROVIDERS.md) · [Train on Colab](#google-colab) · [Open the notebook](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb)

## First local run

1. Choose **Create sample** in Projects. Cota generates 60 scenes with circles, triangles, squares and stars. The split contains 42 training images, 12 validation images and 6 test images.
2. Open **Dataset → Train YOLO** and choose a preset. **Quick test** runs 5 epochs at 320 px. For the shortest CPU run, set 128 px and one epoch. For a longer exercise on the same small sample, try 36 epochs. Starting weights download on first use.
3. Select **Start training**. Follow progress in **Activity**. Cota freezes the approved dataset when you submit the job. Later edits apply to later runs.
4. Download **Model and metrics** or **best.pt**, the weights alone. Successful local and direct Colab runs also make `cota-N.pt` available in **Auto-label**.

![Validation and test metrics for a generated dataset](training.png)

The sample checks that the pipeline works. To measure performance on photographs, reserve independent images from the settings where you will use the detector.

## Plan a real experiment

Define edge cases before labeling. For example, when detecting tree crowns from a drone, decide whether to count dead trees, shrubs and crowns clipped by the frame. Collect different cameras, lighting, seasons and flight heights. Include empty scenes and objects easily confused with the target.

Approve at least one positive image in both training and validation. Use the dataset panel to check each class. If you enable final evaluation, the test split needs a positive example too. Keep this split out of routine tuning.

| Setting | Starting point | When to change it |
| --- | --- | --- |
| Starting model | YOLO26n or YOLO11n | Compare with trusted compatible detection weights from a previous run. |
| Image size | 640 px | Try 960 px if small objects disappear. Higher resolutions need more memory. |
| Batch size | 2 on a computer with little memory | Increase until throughput stops improving or memory becomes tight. |
| Device | CPU | Select **Apple Silicon · MPS**, or **NVIDIA · CUDA 0** with a [compatible installation](SETUP.md#nvidia-gpu). |
| Epochs and patience | 30 and 20 | Use validation trends to choose a longer run. Zero patience disables early stopping. |
| Mosaic and horizontal flip | Probabilities from 0 to 1 | Disable transforms that change the meaning of an object. |
| Seed | Keep it fixed across runs | Record changes in hardware, data and settings alongside the seed. |

Local runs store a dataset snapshot, parameters, training log and available metrics in `runs/N/` inside your [data folder](SETUP.md#where-cota-keeps-your-files). The dataset version depends on class names, image contents, splits and boxes. The local configuration records the digest of the starting weights.

## Read results

**Precision** measures the fraction of detections that are correct. **Recall** measures the fraction of target objects found. **mAP50** averages precision over recall when a box counts as correct at 0.50 intersection over union (IoU). **mAP50–95** repeats it at stricter thresholds. A large gap between them can signal loose boxes. Check the per-class table and missed examples before drawing conclusions.

Choose **Activity → Compare runs** when two runs have finished. The difference column subtracts the first result from the second. Compare runs using the same validation split and protocol. Evaluate the held-out test set after choosing a model.

## Run inference outside Cota

Place your own trusted `best.pt` and `example.jpg` in the working directory. Run this with the Python environment used by Cota. Only load weights you trust because loading a model file can execute code.

```python
from ultralytics import YOLO

result = YOLO("best.pt").predict("example.jpg", conf=0.25, save=False)[0]
for box in result.boxes:
    label = result.names[int(box.cls.item())]
    print(label, float(box.conf.item()), box.xyxy[0].tolist())
```

## Google Colab

Both paths send approved images, including reserved splits, class names, boxes and training settings to Google. Check permissions, account quota and available compute first. Use the official YOLO26n or YOLO11n starting weights, or YOLO26x with the direct connection. Cota omits provider credentials, original filenames, groups and pending images from the training package.

### Notebook

1. In **Dataset → Train YOLO → On Google Colab**, keep **Google notebook · Upload a ZIP** and choose **Prepare Colab ZIP**.
2. Open the [notebook](https://colab.research.google.com/github/josete734/cota/blob/main/notebooks/Cota.ipynb), choose a runtime, run the cells in order and select the ZIP. The notebook accepts up to 512 MiB extracted and 10,000 entries.
3. Download the result before closing the session. In the original project, choose **Activity → Import results**. Cota checks the project and classes. The browser keeps only its latest report. Keep your ZIP for the weights and CSV.

To reuse your own notebook weights, put the trusted `.pt` file under a distinct name in the `models/` folder of your data. Importing the report does not execute the weights.

### Direct connection

Direct training uses the official [Google Colab CLI](https://github.com/googlecolab/google-colab-cli) on the computer running Cota, with an unlocked system keyring. The launcher installs it. For other installations, run `uv tool install google-colab-cli` on macOS or Linux. Cota also looks for it in `PATH` and `~/.local/bin`.

1. In **Settings → Connections**, choose **Connect** next to Google Colab and **Continue with Google**. Paste the one-time code into Cota within five minutes. Never send it in a chat.
2. In **Train YOLO → On Google Colab**, choose Google Colab CPU or T4 GPU as the **Connection method**.
3. Agree to the transfer and compute for that run, then choose **Train on Google Colab**.

Direct uploads support datasets up to 1 GiB. Cota transfers large files in parts, checks the requested T4 on the VM and shows validation metrics in Activity after each epoch. For YOLO26x, start with a small batch (2–4 at 640 px) and reduce it for dense scenes. The T4 uses mixed precision.

**Refresh** in Connections checks access without allocating a runtime. **Disconnect** signs the CLI out on that computer, including terminal use. Finish training first. It does not revoke access in Google or stop existing VMs.

### Resume an interrupted session

If a Colab session is interrupted and you have files saved from that run, place the matching Ultralytics `last.pt`, `best.pt` and `results.csv` in `runs/<failed-job-id>/checkpoint/` inside your data folder. `last.pt` must include the optimizer and the CSV must end on that same epoch. Then ask an agent to call `cota_train` with the original project, settings and consent, adding `resume` with the failed job ID to `options`. The new job verifies the dataset version and settings, transfers the files separately (up to 1 GiB) and preserves the earlier curve. Cota does not keep remote files if the VM disappears.

Keep Cota running during the job. It retrieves the model and metrics and requests shutdown of the runtime after completion, cancellation or failure. After an interruption, check `colab sessions`. If the specific session listed in Activity is still running, use `colab stop -s SESSION_NAME` with its exact name.

The direct workflow has been exercised on CPU and T4. T4 tests included 126 COCO128 photos and a separate four-class synthetic set of 231 images. These are integration checks. COCO pretraining and the small evaluation sets limit what those runs can tell you about accuracy on new data.
