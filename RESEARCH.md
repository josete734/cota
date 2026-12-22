# Design notes

Cota keeps a model’s predictions separate from a reviewer’s annotations. That choice makes it possible to compare several models on one frame, adjust a suggested box and still inspect the original prediction later.

## How the workflow fits together

1. **Import.** [The workspace](cota/store.py) normalizes images and stores class aliases, group membership and review state in SQLite.
2. **Predict.** [Provider adapters](cota/providers.py) convert model-specific output into normalized top-left boxes. Each job has a source and its own prediction layer.
3. **Review.** [The editor](app/editor.tsx) supports direct manipulation and a keyboard workflow. Saving checks the image version to catch concurrent edits.
4. **Freeze.** [Dataset preparation](cota/dataset.py) builds a snapshot of approved images. Training and validation both require at least one labeled object.
5. **Train.** [The queue](cota/jobs.py) runs training separately from interactive requests. The best weights can assist with the next batch.

## Prior art

These references informed the design. This list describes engineering choices and makes no ranking of detection quality.

| Reference | Question it helped answer | Cota’s approach |
| --- | --- | --- |
| [CVAT](https://docs.cvat.ai/docs/annotation/auto-annotation/automatic-annotation/) | How should detector classes map to a project? | Map aliases to an ordered class list. |
| [Label Studio](https://labelstud.io/guide/ml) | How can predictions stay inspectable after review? | Preserve each prediction run and keep a reference on accepted boxes. |
| [Roboflow](https://docs.roboflow.com/) | How can a trained model help on the next batch? | Put trained weights back in the model picker. |
| [X-AnyLabeling](https://github.com/CVHub520/X-AnyLabeling) and [AnyLabeling](https://github.com/vietanhdev/anylabeling) | How can the editor support new model families? | Use a narrow HTTP contract for box detectors. |
| [FiftyOne](https://github.com/voxel51/fiftyone) | How should reviewers look for data quality problems? | Surface repeated boxes, tiny objects, missing classes and split coverage. |
| [Autodistill](https://github.com/autodistill/autodistill) | Must the labeling model also be the training target? | Let independent models propose boxes for one YOLO training dataset. |
| [Ultralytics](https://docs.ultralytics.com/modes/train/) | What makes runs comparable? | Record the dataset version, settings, curves and per-class metrics. |

## Evaluate a labeling model

Measure whether suggestions reduce review effort without hiding missed objects.

1. Reserve whole scenes, flights or recording sessions. Include empty images, partial objects, small targets and changing lighting.
2. Annotate a fixed sample without showing model suggestions. Write down what qualifies as an object.
3. Run each model alone, then try combinations. Match at most one prediction to each reference object of the same class. Check precision and recall at IoU 0.50 and 0.75.
4. Record correction time per image, manual additions and provider cost per 100 images. Inspect some frames where all models agreed or returned nothing.
5. Compare the resulting detectors on the same held-out split. Prefer the least review effort that meets the quality target on the classes that matter.

Exact deduplication can miss visually similar frames. Group related captures before splitting. **Dataset doctor** compares color and difference hashes to flag likely leaks between splits, but similar backgrounds can confuse it.

[Data preparation](docs/DATASETS.md) · [Detector contract](docs/PROVIDERS.md#http-detector) · [Contributing](CONTRIBUTING.md)
