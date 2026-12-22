import {
  ArrowUpRight,
  Boxes,
  Cable,
  ChevronRight,
  Film,
  GitBranch,
  ListChecks,
  MapPinned,
  Radar,
  SlidersHorizontal,
} from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { AgentSetup } from "./agents";
import { ArenaForm } from "./arena";
import {
  api,
  deviceName,
  type Listing,
  largestFile,
  type Project,
  plural,
  runName,
  splits,
  when,
} from "./domain";
import { Ask } from "./forms";
import { PhotoImage } from "./photo";
import { download } from "./zip";

type Health = {
  images: number;
  pending: number;
  trainClasses: number;
  sharedClasses: number;
  noExamples: string[];
  trainOnly: string[];
  coverage: { label: string; train: number; val: number; test: number }[];
};
type SplitPlan = {
  revision: string;
  before: number;
  after: number;
  swaps: { toTrain: number[]; toVal: number[]; gained: string[] }[];
};
type Version = { id: number; name: string; images: number; created: string };
type Plan = {
  goal: string;
  revision: string;
  imageEpochs: number;
  recipe: { model: string; epochs: number; size: number; device: string; options: Record<string, unknown> };
  warnings: string;
  steps: { tool: string; instruction: string }[];
  canTrain: boolean;
};
type Result = {
  models: { source: string; images: number; precision: number; recall: number }[];
  errors: { id: number; source: string; job: number; fp: number; fn: number }[];
};
type Props = {
  project: Project;
  listing: Listing;
  online: boolean;
  view: StudioView;
  show: (view: StudioView) => void;
  choose: (id: number) => void;
  refresh: (target?: number) => void;
  activity: () => void;
};
export const studioViews = [
  ["doctor", "Dataset doctor", Radar],
  ["queue", "Review queue", ListChecks],
  ["video", "Video & examples", Film],
  ["versions", "Versions", GitBranch],
  ["experiments", "Experiments", SlidersHorizontal],
  ["delivery", "Model delivery", Boxes],
  ["drone", "Drone mode", MapPinned],
  ["agents", "Agents & MCP", Cable],
] as const;
export type StudioView = (typeof studioViews)[number][0];
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function Studio({ project, listing, online, view, show, choose, refresh, activity }: Props) {
  const { images, models } = listing;
  const ask = useContext(Ask);
  const [busy, working] = useState(false),
    [message, notify] = useState(""),
    [error, fail] = useState("");
  const [health, diagnose] = useState<Health>(),
    [plan, preview] = useState<SplitPlan>(),
    [pairs, pair] = useState<{ ids: number[]; crossSplit: boolean }[]>();
  const [versions, list] = useState<Version[]>([]),
    [name, rename] = useState(""),
    [filter, search] = useState("");
  const [selection, select] = useState<number[]>([]),
    [priority, rank] =
      useState<{ id: number; uncertainty?: number; disagreement?: number; similarity?: number }[]>(),
    [page, turn] = useState(0);
  const [interval, rate] = useState(1),
    [limit, cap] = useState(60),
    [clip, attach] = useState<File>(),
    [ref, reference] = useState(0);
  const [model, weights] = useState("yolo26n.pt"),
    [format, convert] = useState("onnx"),
    [size, resize] = useState(640);
  const [goal, describe] = useState("Quick baseline for small objects"),
    [pipeline, propose] = useState<Plan>(),
    [evaluation, evaluate] = useState<Result>();
  const [change, threshold] = useState(0),
    [raster, pickRaster] = useState<File>(),
    [bounds, extent] = useState(""),
    [tile, tileSize] = useState(1280);
  // The palette, the Back button and this rail can all change the view.
  const [opened, reset] = useState(view);
  if (opened !== view) {
    reset(view);
    notify("");
    fail("");
    turn(0);
    search("");
  }
  const pid = project.id;
  const call = useCallback(
    <T,>(action: string, params: object = {}) => api<T>("studio", { project: pid, action, ...params }),
    [pid],
  );
  const [updated, revise] = useState(0);
  useEffect(() => {
    let current = true;
    if (updated > 0) diagnose(undefined);
    Promise.all([call<Health>("audit_dataset"), call<{ items: Version[] }>("versions")])
      .then(([h, v]) => {
        if (current) {
          diagnose(h);
          list(v.items);
        }
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [call, updated]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    working(true);
    notify("");
    fail("");
    try {
      await task();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      working(false);
    }
  }
  function update(msg: string) {
    notify(msg);
    revise((n) => n + 1);
    preview(undefined);
    pair(undefined);
    select([]);
    rank(undefined);
    turn(0);
    propose(undefined);
    refresh();
  }
  function queue(action: string, args: object) {
    return run(async () => {
      await call(action, { ...args, confirm: true });
      refresh();
      activity();
    });
  }
  const rows = new Map(images.map((i) => [i.id, i]));
  const ordered = priority
    ? priority.flatMap((a) => rows.get(a.id) ?? [])
    : images.filter((i) => i.name.toLowerCase().includes(filter.toLowerCase()));
  const selected = selection.flatMap((id) => rows.get(id) ?? []);
  const pending = images.filter((i) => !i.reviewed && i.split !== "test");
  const source = rows.get(ref);
  const targets = (selected.length ? selected : pending)
    .filter((i) => i.id !== ref && i.split !== "test")
    .slice(0, 300);
  const sample = selection.length ? selection : images.slice(0, 16).map((i) => i.id);
  const sequence = targets.filter((i) => i.batch === source?.batch && i.id > ref).sort((a, b) => a.id - b.id);
  async function batch(reviewed: boolean) {
    const empty = selected.filter((i) => !i.count).length;
    const action = reviewed ? "Approve" : "Reopen";
    if (
      !(await ask({
        title: `${action} ${plural(selected.length, "image")}?`,
        text: `${empty ? `${empty} without saved boxes. ` : ""}Suggestions are not included. Cota saves a version first.`,
        action,
      }))
    )
      return;
    run(async () => {
      const result = await call<{ checkpoint: number }>("batch_review", {
        confirm: true,
        edits: selected.map((i) => ({ id: i.id, version: i.version, reviewed })),
      });
      update(
        `${reviewed ? "Approved" : "Reopened"} ${plural(selected.length, "image")}. Version #${result.checkpoint} keeps the previous state.`,
      );
    });
  }
  async function discard() {
    if (
      !(await ask({
        title: `Delete ${plural(selected.length, "image")}?`,
        text: "Boxes and suggestions go with them. Cota saves a version first, so you can recover them from Versions.",
        action: "Delete",
        danger: true,
      }))
    )
      return;
    run(async () => {
      const result = await call<{ checkpoint: number }>("remove_images", {
        confirm: true,
        ids: selected.map((i) => i.id),
      });
      update(`Deleted ${plural(selected.length, "image")}. Version #${result.checkpoint} keeps them.`);
    });
  }
  const field = (
    <div className="labFields">
      <label>
        Weights
        <select value={model} onChange={(e) => weights(e.target.value)}>
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <label>
        Resolution
        <select value={size} onChange={(e) => resize(+e.target.value)}>
          {[320, 640, 960, 1280].map((n) => (
            <option value={n} key={n}>
              {n} px
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  return (
    <main className="lab">
      <aside className="labRail">
        <div className="caption">Studio</div>
        {studioViews.map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            aria-current={view === id ? "page" : undefined}
            onClick={() => show(id)}
          >
            <Icon />
            {label}
            {id === "queue" && !!selection.length && <small>{selection.length}</small>}
          </button>
        ))}
        <div className="labSignal">
          <small>Approved</small>
          <strong>{health?.images ? pct(1 - health.pending / health.images) : "—"}</strong>
          <div className="labBars">
            {Array.from({ length: 24 }, (_, n) => {
              const portion = images.slice(
                Math.floor((n * images.length) / 24),
                Math.floor(((n + 1) * images.length) / 24),
              );
              return (
                <i
                  key={String(n + 1)}
                  style={{
                    height: pct(portion.filter((i) => i.reviewed).length / Math.max(1, portion.length)),
                  }}
                />
              );
            })}
          </div>
          <small>
            {health?.pending ?? 0} pending · {images.length} total
          </small>
        </div>
      </aside>
      <section className="labMain">
        <div className="labTitle">
          <div className="caption">{project.name}</div>
          <h1>{studioViews.find(([id]) => id === view)?.[1]}</h1>
        </div>
        {message && (
          <p role="status" className="labNote">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="labNote">
            {error}
          </p>
        )}
        <fieldset disabled={busy} aria-busy={busy}>
          {view === "doctor" && health && (
            <>
              <div className="labStats">
                {[
                  [`${health.sharedClasses}/${health.trainClasses}`, "Classes in training and validation"],
                  [health.noExamples.length, "Without examples"],
                  [health.pending, "Pending review"],
                ].map(([value, label]) => (
                  <div key={label}>
                    <strong>{value}</strong>
                    <span>{label}</span>
                  </div>
                ))}
              </div>
              <div className="row wrap">
                <button
                  type="button"
                  className="primary"
                  onClick={() => run(async () => preview(await call<SplitPlan>("suggest_split")))}
                >
                  Preview split changes <ChevronRight />
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={() =>
                    run(async () =>
                      pair((await call<{ matches: NonNullable<typeof pairs> }>("find_duplicates")).matches),
                    )
                  }
                >
                  Find similar pairs
                </button>
                <button type="button" className="outline" onClick={() => show("queue")}>
                  Review images <ArrowUpRight />
                </button>
              </div>
              {plan && (
                <div className="labBlock">
                  <h3>
                    {plan.swaps.length
                      ? `${plan.before} → ${plan.after} classes in both splits`
                      : "No safe swaps found"}
                  </h3>
                  <p>Only approved groups of equal size can move. Test images stay fixed.</p>
                  {plan.swaps.map((s) => (
                    <div className="labLine" key={s.toTrain.join()}>
                      <span>To training · #{s.toTrain.join(", #")}</span>
                      <span>To validation · #{s.toVal.join(", #")}</span>
                      <b>+ {s.gained.join(", ")}</b>
                    </div>
                  ))}
                  {!!plan.swaps.length && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        run(async () => {
                          await call("apply_split", { confirm: true, revision: plan.revision });
                          update("Split updated. The previous version is in Versions.");
                        })
                      }
                    >
                      Apply {plural(plan.swaps.length, "swap")}
                    </button>
                  )}
                </div>
              )}
              {pairs && (
                <div className="labBlock">
                  <h3>{pairs.length ? "Potential duplicates" : "No similar pairs found"}</h3>
                  {pairs.map((pair) => (
                    <div key={pair.ids.join()} className="labLine">
                      {pair.ids.map((id) => (
                        <button type="button" key={id} onClick={() => choose(id)}>
                          <PhotoImage id={id} thumb />#{id}
                        </button>
                      ))}
                      <span>{pair.crossSplit ? "Different splits" : "Same split"}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="labBlock">
                <div className="row wrap">
                  <h3>Class coverage</h3>
                  <div className="grow" />
                  <small>Approved images per class</small>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Class</th>
                      {Object.values(splits).map((name) => (
                        <th key={name}>{name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {health.coverage.map((c) => (
                      <tr key={c.label}>
                        <td>{c.label}</td>
                        {(["train", "val", "test"] as const).map((s) => (
                          <td key={s}>
                            <span className={!c[s] && s !== "test" ? "gapValue" : ""}>{c[s]}</span>
                            <meter min={0} max={Math.max(1, c.train, c.val, c.test)} value={c[s]} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {view === "queue" && (
            <>
              <div className="row wrap">
                <input
                  aria-label="Filter images"
                  placeholder="Find an image"
                  value={filter}
                  onChange={(e) => {
                    search(e.target.value);
                    rank(undefined);
                    turn(0);
                  }}
                />
                <button
                  type="button"
                  title="Local CLIP search. First use downloads 338 MiB of weights."
                  className="outline"
                  disabled={!filter.trim()}
                  onClick={() =>
                    run(async () => {
                      const results = await call<{ matches: NonNullable<typeof priority> }>(
                        "semantic_search",
                        { query: filter, confirm: true, limit: 100 },
                      );
                      rank(results.matches);
                      turn(0);
                      notify(`CLIP · Top ${results.matches.length} matches for “${filter}”`);
                    })
                  }
                >
                  Search by meaning
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={() =>
                    run(async () => {
                      turn(0);
                      search("");
                      rank(
                        priority
                          ? undefined
                          : (
                              await call<{ items: NonNullable<typeof priority> }>("active_learning", {
                                limit: 100,
                              })
                            ).items,
                      );
                    })
                  }
                >
                  {priority ? "All images" : "Prioritize uncertain images"}
                </button>
              </div>
              <p>
                {priority?.[0]?.similarity !== undefined
                  ? "Images ranked by visual similarity to the text query."
                  : priority
                    ? "Up to 100 pending images ranked by disagreement, uncertainty and visual diversity. Test images stay out."
                    : "Open an image to edit it. Select multiple images for review, labeling or a benchmark."}
              </p>
              <div className="row wrap">
                <button
                  type="button"
                  className="outline"
                  onClick={() =>
                    select(
                      Array.from(
                        new Set([...selection, ...ordered.slice(page * 12, page * 12 + 12).map((i) => i.id)]),
                      ).slice(0, 200),
                    )
                  }
                >
                  Select page
                </button>
                <button type="button" disabled={!selected.length} onClick={() => select([])}>
                  Clear · {selected.length}
                </button>
                <div className="grow" />
                <button type="button" className="outline" disabled={!selected.length} onClick={discard}>
                  Delete
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={!selected.length}
                  onClick={() => batch(false)}
                >
                  Reopen
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!selected.length}
                  onClick={() => batch(true)}
                >
                  Approve selected
                </button>
              </div>
              <div className="labPhotos">
                {ordered.slice(page * 12, page * 12 + 12).map((i) => (
                  <article key={i.id}>
                    <button type="button" onClick={() => choose(i.id)}>
                      <PhotoImage id={i.id} name={i.name} thumb />
                      <span>
                        #{i.id} · {splits[i.split]} · {plural(i.count, "box", "boxes")}
                      </span>
                    </button>
                    <div className="row">
                      <label>
                        <input
                          type="checkbox"
                          aria-label={`Select ${i.name}`}
                          checked={selection.includes(i.id)}
                          disabled={selected.length >= 200 && !selection.includes(i.id)}
                          onChange={(e) =>
                            select(
                              e.target.checked ? [...selection, i.id] : selection.filter((id) => id !== i.id),
                            )
                          }
                        />
                        Select
                      </label>
                      <small className={i.reviewed ? "ok" : ""}>{i.reviewed ? "Approved" : "Pending"}</small>
                    </div>
                  </article>
                ))}
              </div>
              {!ordered.length && <p>No images match this view.</p>}
              <div className="row">
                <button type="button" disabled={!page} onClick={() => turn(page - 1)}>
                  Previous
                </button>
                <small>
                  {page + 1} / {Math.max(1, Math.ceil(ordered.length / 12))}
                </small>
                <button
                  type="button"
                  disabled={(page + 1) * 12 >= ordered.length}
                  onClick={() => turn(page + 1)}
                >
                  Next
                </button>
              </div>
            </>
          )}
          {view === "video" && (
            <>
              <h3>Extract frames</h3>
              <p>Frames from the same clip stay in one split.</p>
              <label className="drop">
                <Film />
                {clip?.name ?? "Choose video"}
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-msvideo,video/x-m4v"
                  onChange={(e) => attach(e.target.files?.[0])}
                />
                <small>MP4, MOV or AVI · Up to {largestFile()}</small>
              </label>
              <div className="labFields">
                <label>
                  Interval in seconds
                  <input
                    type="number"
                    step=".1"
                    value={interval || ""}
                    min=".1"
                    max="600"
                    onChange={(e) => rate(+e.target.value)}
                  />
                </label>
                <label>
                  Maximum samples
                  <input
                    type="number"
                    value={limit || ""}
                    min="1"
                    max="300"
                    onChange={(e) => cap(+e.target.value)}
                  />
                </label>
              </div>
              <label>
                Minimum visual change · {change ? pct(change) : "Keep all samples"}
                <input
                  type="range"
                  min="0"
                  max=".3"
                  step=".01"
                  value={change}
                  onChange={(e) => threshold(+e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary"
                disabled={!clip}
                onClick={() =>
                  run(async () => {
                    const r = await api<{ added: number; skipped: number }>(
                      `import-video?project=${pid}&interval=${interval}&limit=${limit}&change=${change}`,
                      clip,
                    );
                    update(
                      `Imported ${plural(r.added, "new frame")} · ${plural(r.skipped, "similar sample")} skipped.`,
                    );
                  })
                }
              >
                Import frames
              </button>
              <div className="labBlock">
                <h3>Label by example</h3>
                <p>
                  Pick a saved example. YOLOE suggests objects in selected images or the first 300 pending
                  images. Tracking uses later frames of the same sequence. Both leave approval to you.
                </p>
                <label>
                  Reference image
                  <select value={ref} onChange={(e) => reference(+e.target.value)}>
                    <option value={0}>Select an image with saved boxes</option>
                    {images
                      .filter((i) => i.count && i.split !== "test")
                      .map((i) => (
                        <option value={i.id} key={i.id}>
                          #{i.id} · {i.name}
                        </option>
                      ))}
                  </select>
                </label>
                {source && (
                  <div className="labLine">
                    <PhotoImage id={ref} thumb />
                    <span>{plural(source.count, "saved box", "saved boxes")}</span>
                  </div>
                )}
                <div className="row wrap">
                  <button
                    type="button"
                    className="outline"
                    disabled={!source || !targets.length}
                    onClick={() =>
                      queue("label_by_example", {
                        id: ref,
                        version: source?.version,
                        ids: targets.map((i) => i.id),
                      })
                    }
                  >
                    YOLOE · {plural(targets.length, "image")}
                  </button>
                  <button
                    type="button"
                    className="outline"
                    disabled={!source?.batch || !sequence.length}
                    onClick={() =>
                      queue("propagate_labels", {
                        id: ref,
                        version: source?.version,
                        ids: sequence.map((i) => i.id),
                      })
                    }
                  >
                    Track · {plural(sequence.length, "frame")}
                  </button>
                </div>
              </div>
            </>
          )}
          {view === "versions" && (
            <>
              <h3>Save a version</h3>
              <p>
                Keep classes, annotations and splits. Restore into a new project at any time. Download a
                backup to keep a separate copy of the images.
              </p>
              <div className="row wrap">
                <input
                  aria-label="Version name"
                  placeholder="Version name"
                  maxLength={80}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                <button
                  type="button"
                  className="primary"
                  disabled={!name.trim()}
                  onClick={() =>
                    run(async () => {
                      await call("create_version", { confirm: true, name });
                      rename("");
                      revise((n) => n + 1);
                      notify("Version saved.");
                    })
                  }
                >
                  Save version
                </button>
              </div>
              <div className="labBlock">
                {versions.length === 0 && <p>No versions yet.</p>}
                {versions.map((v) => (
                  <div className="labLine" key={v.id}>
                    <div className="grow">
                      <b>
                        #{v.id} · {v.name}
                      </b>
                      <small>
                        {plural(v.images, "image")} · {when(v.created)}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="outline"
                      onClick={() =>
                        run(async () => {
                          const diff = await call<
                            Record<"added" | "removed" | "boxes" | "split" | "reviewed", number[]> & {
                              labelsChanged: boolean;
                            }
                          >("diff_versions", { version: v.id });
                          notify(
                            `Since #${v.id} · ${plural(diff.added.length, "image")} added · ${diff.removed.length} deleted · ${plural(diff.boxes.length, "image")} with box changes · ${plural(diff.split.length, "split change")} · ${plural(diff.reviewed.length, "approval change")}${diff.labelsChanged ? " · class list changed" : ""}`,
                          );
                        })
                      }
                    >
                      Compare
                    </button>
                    <button
                      type="button"
                      className="outline"
                      onClick={() =>
                        run(async () => {
                          const r = await call<{ project: number }>("restore_version", {
                            confirm: true,
                            version: v.id,
                            name: `${project.name.slice(0, 54)} · copy of v${v.id}`,
                          });
                          refresh(r.project);
                        })
                      }
                    >
                      Restore as copy
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {view === "experiments" && (
            <>
              <h3>Plan a training run</h3>
              <p>
                Local presets recognize quick tests and aerial or small objects. Only approved data is used.
                Change the objective to preview a new plan.
              </p>
              <div className="row wrap">
                <input
                  aria-label="Training objective"
                  value={goal}
                  onChange={(e) => {
                    describe(e.target.value);
                    propose(undefined);
                  }}
                />
                <button
                  type="button"
                  disabled={!goal.trim()}
                  className="primary"
                  onClick={() => run(async () => propose(await call<Plan>("plan_pipeline", { goal })))}
                >
                  Preview plan
                </button>
              </div>
              {pipeline && (
                <div className="labBlock">
                  <h3>
                    {pipeline.recipe.model} · {plural(pipeline.recipe.epochs, "epoch")} ·{" "}
                    {pipeline.recipe.size} px · {deviceName(pipeline.recipe.device)}
                  </h3>
                  <p>
                    {plural(pipeline.imageEpochs, "training image pass", "training image passes")}.{" "}
                    {pipeline.warnings}
                  </p>
                  {pipeline.steps.map((s, i) => (
                    <div className="labLine" key={s.tool}>
                      <small>{i + 1}</small>
                      <span>{s.instruction}</span>
                    </div>
                  ))}
                  <div className="row wrap">
                    <button
                      type="button"
                      disabled={!pipeline.canTrain}
                      className="primary"
                      onClick={() => queue("execute_pipeline", { goal, revision: pipeline.revision })}
                    >
                      Save version & train
                    </button>
                    <button
                      type="button"
                      disabled={!pipeline.canTrain}
                      className="outline"
                      onClick={() =>
                        queue("train_matrix", {
                          recipes: [pipeline.recipe, { ...pipeline.recipe, model: "yolo11n.pt" }],
                        })
                      }
                    >
                      Train both · YOLO26n + 11n
                    </button>
                  </div>
                </div>
              )}
              <ArenaForm
                key={models.join()}
                models={models}
                count={images.filter((i) => i.reviewed && i.split === "val").length}
                queue={queue}
              />
              <div className="labBlock">
                <h3>Validation errors</h3>
                <p>
                  Match the latest predictions from each source against approved validation images at IoU 0.5.
                </p>
                <button
                  type="button"
                  className="outline"
                  onClick={() => run(async () => evaluate(await call<Result>("evaluate_model")))}
                >
                  Evaluate predictions
                </button>
                {evaluation && !evaluation.models.length && (
                  <p>Run auto-labeling on validation images first.</p>
                )}
                {evaluation?.models.map((m) => (
                  <div className="labLine" key={m.source}>
                    <b>{runName(m.source)}</b>
                    {plural(m.images, "image")} · precision {pct(m.precision)} · recall {pct(m.recall)}
                  </div>
                ))}
                {evaluation?.errors.map((e) => (
                  <button
                    type="button"
                    className="labLine"
                    key={`${e.job}-${e.id}`}
                    onClick={() => choose(e.id)}
                  >
                    #{e.id} · {runName(e.source)} · {e.fp} extra · {e.fn} missed <ArrowUpRight />
                  </button>
                ))}
              </div>
            </>
          )}
          {view === "delivery" && (
            <>
              <h3>Run local inference</h3>
              {field}
              <p>
                Use your Review queue selection or the first 16 project images. Tiled detection scans for
                small objects in aerial imagery.
              </p>
              <div className="row wrap">
                <button
                  type="button"
                  className="outline"
                  disabled={!images.length}
                  onClick={() =>
                    queue("benchmark", {
                      model,
                      size,
                      ids: sample.slice(0, 100),
                    })
                  }
                >
                  Benchmark CPU
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={!images.length}
                  onClick={() =>
                    queue("predict", {
                      model,
                      tile: size,
                      ids: sample,
                    })
                  }
                >
                  Run tiled detection
                </button>
              </div>
              <div className="labBlock">
                <h3>Export model</h3>
                <p>
                  Packages include class names and a fingerprint of the original weights. Download completed
                  packages from Activity.
                </p>
                <label>
                  Target platform
                  <select value={format} onChange={(e) => convert(e.target.value)}>
                    <option value="onnx">ONNX</option>
                    <option value="coreml">Core ML · macOS</option>
                    <option value="torchscript">TorchScript</option>
                    <option value="engine">TensorRT · NVIDIA GPU</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="primary"
                  onClick={() => queue("export_model", { model, size, format })}
                >
                  Export {model}
                </button>
              </div>
            </>
          )}
          {view === "agents" && <AgentSetup project={pid} online={online} />}
          {view === "drone" && (
            <>
              <h3>Import an orthophoto</h3>
              <p>
                Use a north-up WGS84 GeoTIFF or provide the verified outer bounds for an orthorectified image.
                Cota keeps the tiles in one split. The dataset manifest and backups will contain precise
                locations.
              </p>
              <label className="drop">
                <MapPinned />
                {raster?.name ?? "Choose orthophoto"}
                <input
                  type="file"
                  accept=".tif,.tiff,.jpg,.jpeg,.png,.webp"
                  onChange={(e) => pickRaster(e.target.files?.[0])}
                />
                <small>GeoTIFF, JPG, PNG or WebP · 84 MP · Up to {largestFile("160 MiB")}</small>
              </label>
              {raster && !/\.tiff?$/i.test(raster.name) && <TilePreview file={raster} size={tile} />}
              <label>
                Outer bounds (optional for GeoTIFF)
                <input
                  value={bounds}
                  onChange={(e) => extent(e.target.value)}
                  placeholder="West, south, east, north · decimal degrees"
                />
              </label>
              <label>
                Tile size
                <select value={tile} onChange={(e) => tileSize(+e.target.value)}>
                  {[640, 1024, 1280, 2048, 4096].map((n) => (
                    <option value={n} key={n}>
                      {n} px
                    </option>
                  ))}
                </select>
              </label>
              <div>
                <button
                  type="button"
                  className="primary"
                  disabled={!raster}
                  onClick={() =>
                    run(async () => {
                      const params = new URLSearchParams({ project: String(pid), size: String(tile) });
                      if (bounds.trim()) {
                        const coords = bounds.trim().split(/[ ,]+/).map(Number);
                        if (coords.length !== 4 || !coords.every(Number.isFinite))
                          throw new Error("Supply four valid bounds.");
                        params.set("bounds", JSON.stringify(coords));
                      }
                      const result = await api<{ added: number; duplicates: number }>(
                        `import-raster?${params}`,
                        raster,
                      );
                      update(
                        `Imported ${plural(result.added, "tile")} · ${plural(result.duplicates, "duplicate")} skipped.`,
                      );
                    })
                  }
                >
                  Import tiles
                </button>
              </div>
              <div className="labBlock">
                <h3>Export mapped objects</h3>
                <p>
                  Only approved tiles with a verified footprint can be exported. A camera GPS position alone
                  cannot locate an object on the ground.
                </p>
                <button
                  type="button"
                  className="outline"
                  onClick={() =>
                    run(async () => {
                      const data = await api<{ features: unknown[]; omitted: number }>(
                        `geojson?project=${pid}`,
                      );
                      if (!data.features.length)
                        throw new Error("No mapped objects. The approved tiles have no boxes.");
                      download(
                        new Blob([JSON.stringify(data)], { type: "application/geo+json" }),
                        `cota-${pid}.geojson`,
                      );
                      notify(
                        `Exported ${plural(data.features.length, "object")} · ${plural(data.omitted, "approved image")} without coordinates omitted.`,
                      );
                    })
                  }
                >
                  Download GeoJSON
                </button>
              </div>
            </>
          )}
        </fieldset>
      </section>
    </main>
  );
}

function TilePreview({ file, size }: { file: File; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [caption, setCaption] = useState("");
  useEffect(() => {
    let active = true;
    const canvas = ref.current,
      context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    setCaption("");
    context.clearRect(0, 0, canvas.width, canvas.height);
    createImageBitmap(file)
      .then((bitmap) => {
        try {
          if (!active) return;
          const { width, height } = bitmap;
          const scale = Math.min(1100 / width, 420 / height);
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          context.beginPath();
          for (let x = size; x < width; x += size) {
            context.moveTo(x * scale, 0);
            context.lineTo(x * scale, canvas.height);
          }
          for (let y = size; y < height; y += size) {
            context.moveTo(0, y * scale);
            context.lineTo(canvas.width, y * scale);
          }
          context.lineWidth = 3;
          context.strokeStyle = "#14161c99";
          context.stroke();
          context.lineWidth = 1.5;
          context.strokeStyle = "white";
          context.stroke();
          const columns = Math.ceil(width / size),
            rows = Math.ceil(height / size);
          setCaption(
            `${width} × ${height} px · ${columns} × ${rows} grid · ${plural(columns * rows, "tile")}`,
          );
        } finally {
          bitmap.close();
        }
      })
      .catch(() => {
        if (active) setCaption("Preview unavailable.");
      });
    return () => {
      active = false;
    };
  }, [file, size]);
  return (
    <figure className="tilePreview">
      <canvas ref={ref} aria-label="Preview of tile boundaries" />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
