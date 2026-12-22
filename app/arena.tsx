import { useState } from "react";
import { api, plural } from "./domain";

export function ArenaForm({
  models,
  count,
  queue,
}: {
  models: string[];
  count: number;
  queue: (action: string, args: object) => void;
}) {
  const [base, setBase] = useState(models[0]),
    [candidate, setCandidate] = useState(models[1]);
  const [budget, setBudget] = useState(""),
    [gain, setGain] = useState("1");
  const valid =
    base &&
    candidate &&
    base !== candidate &&
    gain !== "" &&
    +gain >= 0 &&
    +gain <= 100 &&
    (budget === "" || (+budget >= 1 && +budget <= 600000));
  return (
    <section className="labBlock">
      <h3>Model arena</h3>
      <p>
        {count
          ? `Run both models on the same ${plural(Math.min(count, 200), "approved validation image")} at 640 px on CPU. Test images stay out. The report appears in Activity.`
          : "Approve validation images first. Both models run on the same images, and test images stay out."}
      </p>
      <div className="labFields">
        <label>
          Baseline
          <select value={base} onChange={(e) => setBase(e.target.value)}>
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          Challenger
          <select value={candidate} onChange={(e) => setCandidate(e.target.value)}>
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          Minimum F1 gain (points)
          <input
            type="number"
            value={gain}
            min="0"
            max="100"
            step=".1"
            onChange={(e) => setGain(e.target.value)}
          />
        </label>
        <label>
          Maximum p95 (ms)
          <input
            type="number"
            min="1"
            value={budget}
            placeholder="No limit"
            onChange={(e) => setBudget(e.target.value)}
          />
        </label>
      </div>
      <button
        className="primary"
        type="button"
        disabled={!valid || count === 0}
        onClick={() =>
          queue("run_arena", {
            models: [base, candidate],
            minGain: +gain / 100,
            ...(budget ? { maxP95: +budget } : {}),
          })
        }
      >
        Compare detectors
      </button>
    </section>
  );
}

type Scores = {
  challenger: string | null;
  revision: string;
  size: number;
  confidence: number;
  approved: number;
  minGain: number;
  maxP95: number | null;
  models: {
    source: string;
    f1: number;
    precision: number;
    recall: number;
    p50: number;
    p95: number;
    bytes: number;
    cpuMsPerImage?: number;
    tensorBytes?: number;
    fn: number;
    fp: number;
  }[];
  errors: { id: number; source: string; fp: number; fn: number }[];
};
const pct = (n: number) => `${(100 * n).toFixed(1)}%`;
export function ArenaReport({
  project,
  job,
  choose,
}: {
  project: number;
  job: number;
  choose: (id: number) => void;
}) {
  const [result, show] = useState<Scores>(),
    [image, inspect] = useState<{ id: number; jpeg: string }>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  const [next, plan] = useState<{
    classes: { label: string; fn: number; fp: number }[];
    items: { id: number; reference: number }[];
  }>();
  async function improve() {
    setBusy(true);
    fail("");
    try {
      plan(await api("studio", { action: "improvement_plan", job, project }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function load(id?: number) {
    setBusy(true);
    fail("");
    try {
      if (id) {
        const { jpeg } = await api<{ jpeg: string }>("studio", {
          action: "inspect_failures",
          job,
          project,
          id,
          confirm: true,
        });
        inspect({ id, jpeg });
      } else show(await api<Scores>("studio", { action: "arena_report", job, project }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="arena">
      <button
        type="button"
        disabled={busy}
        className="outline"
        aria-expanded={!!result}
        onClick={() => (result ? show(undefined) : load())}
      >
        {result ? "Close report" : "View comparison"}
      </button>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <h3>{result.challenger ? `Review ${result.challenger}` : "Keep the baseline"}</h3>
          <small>
            {plural(result.approved, "validation image")} · {result.size} px · confidence{" "}
            {pct(result.confidence)} · IoU 0.5 · revision {result.revision}
          </small>
          <p>
            Minimum F1 gain {pct(result.minGain)}
            {result.maxP95 ? ` · p95 limit ${result.maxP95} ms` : ""}. No model was switched.
          </p>
          {result.models.map((m) => (
            <div key={m.source} className="arenaScore">
              <b>
                {m.source} · F1 {pct(m.f1)}
              </b>
              <meter min={0} max={1} value={m.f1} aria-label={`F1 for ${m.source}`} />
              <span>
                Precision {pct(m.precision)} · recall {pct(m.recall)} · {m.fp} extra · {m.fn} missed
              </span>
              <small>
                p50 {m.p50} ms · p95 {m.p95} ms · {(m.bytes / 1048576).toFixed(1)} MiB on disk
              </small>
              {m.cpuMsPerImage !== undefined && (
                <small>
                  CPU {m.cpuMsPerImage} ms per image
                  {m.tensorBytes ? ` · ${(m.tensorBytes / 1048576).toFixed(1)} MiB in model tensors` : ""}
                </small>
              )}
            </div>
          ))}
          {!!result.errors.length && (
            <p>
              Inspect a validation image to see the saved reference and every prediction at the time of this
              run.
            </p>
          )}
          <div className="row wrap">
            {[...new Set(result.errors.map((r) => r.id))].map((id) => (
              <button type="button" disabled={busy} className="outline" key={id} onClick={() => load(id)}>
                #{id}
              </button>
            ))}
          </div>
          {image && (
            <>
              <img
                className="arenaPanels"
                src={`data:image/jpeg;base64,${image.jpeg}`}
                alt={`Reference and detector predictions for #${image.id}`}
              />
              <button type="button" className="primary" onClick={() => choose(image.id)}>
                Review current image #{image.id}
              </button>
            </>
          )}
          <button className="outline" type="button" disabled={busy} onClick={improve}>
            Find training examples for baseline errors
          </button>
          {next && (
            <>
              <p>
                {next.classes
                  .slice(0, 6)
                  .map((c) => `${c.label} · ${c.fn} missed · ${c.fp} extra`)
                  .join("  /  ") || "No baseline errors."}
              </p>
              <div className="row wrap">
                {next.items.map((item) => (
                  <button type="button" className="outline" key={item.id} onClick={() => choose(item.id)}>
                    Review #{item.id} · similar to #{item.reference}
                  </button>
                ))}
              </div>
              {!!next.classes.length && !next.items.length && (
                <p>No eligible training images. Add examples for the classes above.</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
