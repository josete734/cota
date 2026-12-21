import { ArrowRight, Check, Cloud, Cpu, Keyboard, Plus, Scan, Search, Trash2, Upload, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { buildPackage, ColabSteps } from "./colab";
import {
  api,
  type Config,
  type Detail,
  datasetFile,
  initial,
  inStudio,
  type Listing,
  type Photo,
  type Project,
  type ProviderAccount,
  planPartitions,
  type Split,
} from "./domain";
import type { Preferences } from "./preferences";
import { download } from "./zip";

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="row">
        <h2>{title}</h2>
        <button type="button" title="Close" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
type Feedback = { finish: (id?: number) => void; report: (message: string) => void };
export type CommandAction = { id: string; title: string; detail?: string; run: () => void };
export function CommandMenu({
  actions,
  choose,
}: {
  actions: CommandAction[];
  choose: (action: CommandAction) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const normalized = query.trim().toLocaleLowerCase();
  const visible = actions.filter((action) =>
    `${action.title} ${action.detail || ""}`.toLocaleLowerCase().includes(normalized),
  );
  const selected = Math.min(active, Math.max(0, visible.length - 1));
  function move(offset: number) {
    if (visible.length) setActive((selected + offset + visible.length) % visible.length);
  }
  return (
    <div className="commandMenu">
      <div className="find commandSearch">
        <Search />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-label="Search tools or commands"
          placeholder="What would you like to do?"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              move(e.key === "ArrowDown" ? 1 : -1);
            }
            if (e.key === "Enter" && visible[selected]) {
              e.preventDefault();
              choose(visible[selected]);
            }
          }}
        />
        <kbd>↑↓</kbd>
      </div>
      <div className="commandResults" id="command-results" role="listbox" aria-label="Available commands">
        {visible.map((action, index) => (
          <button
            type="button"
            role="option"
            aria-selected={index === selected}
            className={index === selected ? "active" : ""}
            key={action.id}
            onMouseEnter={() => setActive(index)}
            onFocus={() => setActive(index)}
            onClick={() => choose(action)}
          >
            <span>
              <strong>{action.title}</strong>
              {action.detail && <small>{action.detail}</small>}
            </span>
            <ArrowRight />
          </button>
        ))}
        {!visible.length && (
          <div className="commandEmpty">
            <Search />
            <p>No commands match “{query}”.</p>
            <small>Try “import”, “train”, “dataset” or “settings”.</small>
          </div>
        )}
      </div>
      <small className="commandHint">Enter to run · Esc to close · ⌘K to reopen</small>
    </div>
  );
}
const shortcutGroups = [
  {
    title: "Anywhere in Cota",
    rows: [
      ["⌘ / Ctrl + K", "Find tools and commands"],
      ["?", "Open this guide"],
      ["Esc", "Close the dialog or deselect a box"],
    ],
  },
  {
    title: "In the editor",
    rows: [
      ["← / →", "Previous or next image"],
      ["← / → with a box selected", "Move 1 px · Hold Shift for 10 px"],
      ["B", "Draw a box"],
      ["1–9", "Set the class for the selected box or the next one"],
      ["⌘ / Ctrl + D", "Duplicate the selected box"],
      ["Delete / Backspace", "Delete the selected box"],
      ["H", "Show or hide suggestions"],
      ["Enter", "Approve and next"],
      ["⌘ / Ctrl + S", "Save draft"],
      ["⌘ / Ctrl + Z", "Undo · Hold Shift to redo"],
    ],
  },
];
export function ShortcutGuide() {
  return (
    <div className="shortcutGuide">
      <div className="shortcutIntro">
        <Keyboard />
        <p>Use Ctrl instead of ⌘ on Windows and Linux.</p>
      </div>
      {shortcutGroups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          {group.rows.map(([key, description]) => (
            <div className="row" key={key}>
              <span>{description}</span>
              <div className="grow" />
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
const goals = [
  ["Blank project", "Define your own classes and workflow.", ""],
  ["Wildlife surveys", "Count animals in camera-trap images.", "Deer\nFox\nWild boar"],
  ["Drone mapping", "Find tree crowns in aerial imagery.", "Pine\nSpruce\nBroadleaf"],
  ["Traffic monitoring", "Locate people and vehicles.", "Person\nCar\nTruck\nBicycle"],
  ["Quality inspection", "Mark visible defects for review.", "Scratch\nCrack\nDent"],
  ["Existing dataset", "Bring labeled images from YOLO or COCO.", ""],
];
export function ProjectSetup({
  finish,
  report,
  start,
}: Feedback & { start: (source: "upload" | "library" | "zip" | "studio" | "blank") => void }) {
  const [step, go] = useState(0),
    [goal, pick] = useState(0),
    [name, setName] = useState(""),
    [labels, setLabels] = useState(""),
    [busy, setBusy] = useState(false);
  const [source, choose] = useState<Parameters<typeof start>[0]>("upload");
  const classes = labels
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const paths = [
    ["upload", "Upload images"],
    ["library", "Browse image library"],
    ["zip", "Import labeled ZIP"],
    ["studio", "Open video or drone tools"],
    ["blank", "Add images later"],
  ] as const;
  return (
    <form
      className="setupWizard"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (step === 1) {
          go(2);
          return;
        }
        if (step !== 2) return;
        setBusy(true);
        try {
          const row = await api<{ id: number }>("project", { name: name.trim(), labels: classes });
          finish(row.id);
          start(source);
        } catch (e) {
          report((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <div className="wizardTrack">
        {["Goal", "Classes", "Start"].map((label, i) => (
          <span key={label} aria-current={i === step ? "step" : undefined}>
            {i + 1} · {label}
          </span>
        ))}
      </div>
      {step === 0 ? (
        <>
          <h3>What do you want to detect?</h3>
          <div className="goalGrid">
            {goals.map(([title, hint, defaults], i) => (
              <button
                type="button"
                key={title}
                onClick={() => {
                  pick(i);
                  setName(i && i !== 5 ? title : "");
                  setLabels(defaults);
                  choose(i === 5 ? "zip" : i === 2 ? "studio" : i === 0 ? "blank" : "upload");
                  go(1);
                }}
              >
                <b>{title}</b>
                <small>{hint}</small>
              </button>
            ))}
          </div>
        </>
      ) : step === 1 ? (
        <>
          <h3>{goals[goal][0]}</h3>
          <label>
            Project name
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Classes
            <textarea
              rows={5}
              required
              value={labels}
              placeholder="One object type per line"
              onChange={(e) => setLabels(e.target.value)}
            />
          </label>
          <small>
            {goal === 5
              ? "Match the order of the class IDs in your dataset."
              : "Use one class per line. Add aliases with =, for example Vehicle=car=truck."}
          </small>
        </>
      ) : (
        <>
          <h3>{name}</h3>
          <small>{classes.join(" · ")}</small>
          <label>
            Where will your images come from?
            <select value={source} onChange={(e) => choose(e.target.value as typeof source)}>
              {paths.map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <p>
            {goal === 2
              ? "Tile each flight separately to prevent overlap across splits. "
              : goal === 4
                ? "Include clean examples and review them as negatives. "
                : goal === 1
                  ? "Keep frames from one camera event together. "
                  : goal === 3
                    ? "Keep adjacent frames in one split. "
                    : ""}
            Use Project guide to label, review, split, train and evaluate. Creating a project starts no paid
            jobs.
          </p>
        </>
      )}
      {step > 0 && (
        <div className="row">
          <button type="button" disabled={busy} onClick={() => go(step - 1)}>
            Back
          </button>
          <div className="grow" />
          <button
            key={step}
            type="submit"
            className="primary"
            disabled={busy || !name.trim() || !classes.length}
          >
            {step === 1 ? "Continue" : busy ? "Creating…" : "Create project"}
            <ArrowRight />
          </button>
        </div>
      )}
    </form>
  );
}

export function ProjectForm({ project, finish, report }: Feedback & { project?: Project }) {
  const [name, setName] = useState(project?.name ?? "");
  const [labels, setLabels] = useState(project?.labels.join("\n") ?? "");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const classes = labels
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean);
        try {
          const result = await api<{ id?: number }>(project ? "labels" : "project", {
            name,
            labels: classes,
            project: project?.id,
          });
          finish(result.id ?? project?.id);
        } catch (e) {
          report((e as Error).message);
        }
      }}
    >
      {!project && (
        <label>
          Project name
          <input
            required
            maxLength={80}
            placeholder="Forest wildlife"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      <label>
        Classes
        <textarea
          rows={5}
          value={labels}
          required
          onChange={(e) => setLabels(e.target.value)}
          placeholder={"Pedestrian=person\nVehicle=car\nDog"}
        />
      </label>
      <p>One class per line. Use = to add model aliases, for example Vehicle=car=truck.</p>
      {project && <p>Keep existing names and their order. You can edit aliases and append new classes.</p>}
      <button className="primary" type="submit">
        {project ? "Save classes" : "Create project"}
        <ArrowRight />
      </button>
    </form>
  );
}

export function ImportForm({ pid, finish, report }: Feedback & { pid: number }) {
  const [batch, setBatch] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number>();
  const [result, setResult] = useState("");
  async function upload() {
    let duplicates = 0,
      errors = 0,
      last = "";
    setProgress(0);
    for (const [i, file] of files.entries()) {
      try {
        const query = new URLSearchParams({ project: String(pid), name: file.name, batch: batch.trim() });
        const row = await api<{ duplicate: boolean }>(`upload?${query}`, file);
        if (row.duplicate) duplicates++;
      } catch (e) {
        errors++;
        last = `${file.name} · ${(e as Error).message}`;
      }
      setProgress(i + 1);
    }
    if (duplicates || errors) {
      setResult(
        `${files.length - duplicates - errors} added · ${duplicates} duplicates · ${errors} failed. ${last}`,
      );
      report("");
    } else finish();
  }
  return (
    <div className="form">
      <label className="drop">
        <Upload size={24} />
        {files.length === 1
          ? "1 image selected"
          : files.length
            ? `${files.length} images selected`
            : "Choose images"}
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          disabled={progress !== undefined}
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
        <small>JPG, PNG or WebP · 32 MiB and 36 MP per image</small>
      </label>
      <label>
        Source group (optional)
        <input
          maxLength={80}
          disabled={progress !== undefined}
          value={batch}
          onChange={(e) => setBatch(e.target.value)}
          placeholder="Flight 03, south camera…"
        />
      </label>
      <p>Images in the same group stay in one split. Leave blank to split each image independently.</p>
      {result ? (
        <>
          <p>{result}</p>
          <button type="button" className="primary" onClick={() => finish()}>
            Done
          </button>
        </>
      ) : (
        <button
          type="button"
          className="primary"
          disabled={!files.length || progress !== undefined}
          onClick={upload}
        >
          {progress !== undefined ? `Importing ${progress} of ${files.length}` : "Import images"}
        </button>
      )}
    </div>
  );
}

const kinds = {
  yolo: "Local YOLO",
  qdivzero: "QDivZero",
  nan: "NaN",
  openai: "OpenAI",
  gemini: "Google Gemini",
  anthropic: "Anthropic",
  compatible: "OpenAI compatible",
  detector: "HTTP detector",
};
const visionModels = {
  qdivzero: [
    ["unlimited:qwen/qwen-3.8-27b", "Qwen 3.8 27B · Unlimited"],
    ["unlimited:qwen/qwen3.6-35b", "Qwen 3.6 35B · Unlimited"],
    ["unlimited:z.ai/glm-5.3-flash", "GLM 5.3 Flash · Pro"],
    ["subscription:moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro · credits"],
    ["subscription:openai/gpt-6.1-sol", "GPT-6.1 Sol · credits"],
    ["subscription:openai/gpt-6.2-sol", "GPT-6.2 Sol · credits"],
  ],
  nan: [
    ["qwen3.8-flash", "Qwen 3.8 Flash"],
    ["glm5.3-flash", "GLM 5.3 Flash"],
    ["qwen4-35b-a3b", "Qwen 4 35B A3B"],
    ["deepseek-v4-flash", "DeepSeek V4 Flash"],
    ["mimo-v2.6-flash", "MiMo V2.6 Flash"],
    ["qwen3.6", "Qwen 3.6"],
    ["gemma4", "Gemma 4"],
  ],
};
export const examples = {
  yolo: "yolo26n.pt",
  qdivzero: visionModels.qdivzero[0][0],
  nan: visionModels.nan[0][0],
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  gemini: "gemini-2.5-flash",
  compatible: "gemma3",
  detector: "my-detector",
};
function VisionModel({
  config,
  change,
  models,
}: {
  models?: string[];
  config: Config;
  change: (id: string) => void;
}) {
  const { kind, model } = config;
  const base = kind === "qdivzero" || kind === "nan" ? visionModels[kind] : undefined;
  const choices = models?.length ? models.map((id) => [id, base?.find((v) => v[0] === id)?.[1] || id]) : base;
  const selected = choices?.find(([id]) => id === model);
  return (
    <>
      {choices && (
        <label>
          Vision model
          <select value={selected ? model : ""} onChange={(e) => change(e.target.value)}>
            {choices.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="">Custom model ID…</option>
          </select>
        </label>
      )}
      {selected ? (
        <small>{model}</small>
      ) : (
        <label>
          {choices ? "Model ID" : "Vision model"}
          <input
            required
            maxLength={150}
            value={model}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      )}
      {models?.length && <small>{models.length} account models · Check image support before running.</small>}
      {(kind === "qdivzero" || kind === "nan") && (
        <small>
          {kind === "nan"
            ? "Use a NaN inference key (sk-)."
            : "The model prefix determines the plan and credit usage."}{" "}
          <a
            target="_blank"
            rel="noreferrer"
            href={kind === "nan" ? "https://nan.builders/docs/api" : "https://qdiv0.com/en/docs/unlimited"}
          >
            View documentation
          </a>
        </small>
      )}
    </>
  );
}
export function Models({
  cloud,
  configs,
  setConfigs,
  listing,
  start,
  hasPhoto,
  accounts = {},
}: {
  cloud: boolean;
  configs: Config[];
  setConfigs: (cfg: Config[]) => void;
  listing: Listing;
  start: (scope: string, relayCount: number) => Promise<void>;
  hasPhoto: boolean;
  accounts?: Partial<Record<Config["kind"], ProviderAccount>>;
}) {
  const [scope, setScope] = useState(hasPhoto ? "current" : "pending");
  const [busy, setBusy] = useState(false);
  const enabled = configs.filter((c) => c.enabled);
  const external = enabled.filter((c) => c.kind !== "yolo");
  const relays = cloud ? enabled.filter((c) => c.kind === "qdivzero").length : 0;
  const [authorizedCount, authorize] = useState(0);
  const count =
    scope === "current"
      ? Number(hasPhoto)
      : scope === "all"
        ? listing.images.length
        : listing.images.filter((i) => !i.reviewed).length;
  function changeConfigs(next: Config[]) {
    authorize(0);
    setConfigs(next);
  }
  function update(id: string, patch: Partial<Config>) {
    changeConfigs(configs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function managed(config: Config) {
    const account = accounts[config.kind];
    return !!account?.configured && account.models.includes(config.model);
  }
  function addAccount(kind: Config["kind"]) {
    const account = accounts[kind];
    if (!account?.configured) return;
    changeConfigs([
      ...configs,
      { ...initial, id: crypto.randomUUID(), kind, model: account.models[0], key: "" },
    ]);
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (relays && authorizedCount !== count) return;
        authorize(0);
        setBusy(true);
        try {
          await start(scope, relays ? authorizedCount : 0);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>Enable one or more models. Each gets its own layer of suggestions.</p>
      {configs.map((c) => (
        <fieldset key={c.id}>
          <div className="row">
            <input
              type="checkbox"
              aria-label={`Enable ${kinds[c.kind]}`}
              checked={c.enabled}
              onChange={(e) => update(c.id, { enabled: e.target.checked })}
            />
            {c.kind === "yolo" ? <Cpu /> : <Cloud />}
            <select
              value={c.kind}
              aria-label="Connection type"
              onChange={(e) => {
                const kind = e.target.value as Config["kind"];
                update(c.id, {
                  kind,
                  model: examples[kind],
                  url: kind === "compatible" ? "http://127.0.0.1:11434/v1/chat/completions" : "",
                  key: "",
                });
              }}
            >
              {Object.entries(kinds)
                .filter(([k]) => !cloud || ["gemini", "openai", "anthropic", "nan", "qdivzero"].includes(k))
                .map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
            </select>
            {configs.length > 1 && (
              <button
                type="button"
                title="Remove connection"
                onClick={() => changeConfigs(configs.filter((x) => x.id !== c.id))}
              >
                <Trash2 />
              </button>
            )}
          </div>
          {c.enabled &&
            (c.kind === "yolo" ? (
              <>
                <label>
                  Weights
                  <select value={c.model} onChange={(e) => update(c.id, { model: e.target.value })}>
                    {listing.models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Minimum confidence · {Math.round(c.confidence * 100)}%
                  <input
                    type="range"
                    min="0.01"
                    max="0.99"
                    step="0.01"
                    value={c.confidence}
                    onChange={(e) => update(c.id, { confidence: Number(e.target.value) })}
                  />
                </label>
                <small>
                  Cota downloads missing official weights. Put your own trusted .pt files in data/models.
                </small>
              </>
            ) : (
              <>
                <VisionModel
                  models={accounts[c.kind]?.models}
                  config={c}
                  change={(model) => update(c.id, { model })}
                />
                {["compatible", "detector"].includes(c.kind) && (
                  <label>
                    Full service URL
                    <input
                      type="url"
                      required
                      value={c.url}
                      placeholder="https://example.com/detect"
                      onChange={(e) => update(c.id, { url: e.target.value, key: "" })}
                    />
                  </label>
                )}
                <label>
                  {managed(c) ? "Custom key (optional)" : "API key"}
                  <input
                    type="password"
                    autoComplete="off"
                    required={!managed(c) && !["compatible", "detector"].includes(c.kind)}
                    value={c.key}
                    onChange={(e) => update(c.id, { key: e.target.value })}
                    placeholder={managed(c) ? "Leave blank to use the host account" : "In memory only"}
                  />
                </label>
                {managed(c) && (
                  <small className="accountReady">
                    <Check /> Account configured on this host. The saved key stays on the server.
                  </small>
                )}
              </>
            ))}
        </fieldset>
      ))}
      {configs.length < 6 && (
        <div className="accountButtons">
          {Object.entries(accounts)
            .filter(([, account]) => account.configured)
            .map(([kind]) => (
              <button
                type="button"
                className="outline accountButton"
                key={kind}
                onClick={() => addAccount(kind as Config["kind"])}
              >
                <Plus /> {kinds[kind as Config["kind"]]}
              </button>
            ))}
          <button
            type="button"
            className="outline"
            onClick={() =>
              changeConfigs([
                ...configs,
                { ...initial, id: crypto.randomUUID(), kind: "openai", model: examples.openai },
              ])
            }
          >
            <Plus />
            Add model
          </button>
        </div>
      )}
      <label>
        Process
        <select
          value={scope}
          onChange={(e) => {
            authorize(0);
            setScope(e.target.value);
          }}
        >
          {hasPhoto && <option value="current">Current image</option>}
          <option value="pending">All pending images</option>
          <option value="all">Entire project</option>
        </select>
      </label>
      {relays > 0 ? (
        <section className="relayNotice">
          <strong>
            <Cloud />
            QDivZero via Cloudflare
          </strong>
          <p>
            The relay forwards a copy of each image, the classes and your API key to QDivZero. The provider
            may charge for each request.
          </p>
          {external.length > relays && (
            <p>Other providers receive images and classes directly from this browser.</p>
          )}
          <label className="consent">
            <input
              type="checkbox"
              required
              disabled={!count || busy}
              checked={count > 0 && authorizedCount === count}
              onChange={(e) => authorize(e.target.checked ? count : 0)}
            />
            I authorize sending {count} {count === 1 ? "image" : "images"} · {count * relays}{" "}
            {count * relays === 1 ? "request" : "requests"} to QDivZero
          </label>
          <small>The local service connects directly to QDivZero.</small>
        </section>
      ) : (
        external.length > 0 && (
          <p className="warning">
            Selected services receive copies of your images and class names.{" "}
            {cloud ? "This browser connects directly. Use a restricted key." : ""} Charges may apply.
            Reloading clears manual keys.
          </p>
        )
      )}
      <button
        className="primary"
        disabled={busy || !enabled.length || !count || (relays > 0 && authorizedCount !== count)}
        type="submit"
      >
        <Scan />
        Auto-label · {count} × {enabled.length}
      </button>
    </form>
  );
}

export function PartitionForm({ pid, images, finish, report }: Feedback & { pid: number; images: Photo[] }) {
  const approved = images.filter((image) => image.reviewed);
  const [ratios, setRatios] = useState<Record<Split, number>>({ train: 70, val: 20, test: 10 });
  const [busy, setBusy] = useState(false);
  const valid =
    ratios.train > 0 && ratios.val > 0 && ratios.test >= 0 && ratios.train + ratios.val + ratios.test === 100;
  const plan = valid && approved.length ? planPartitions(approved, ratios) : undefined;
  const changed = plan
    ? approved.filter((image) => plan.assignments.get(image.id) !== image.split).length
    : 0;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!plan) return;
        setBusy(true);
        let completed = 0;
        try {
          for (const image of approved) {
            const split = plan.assignments.get(image.id);
            if (!split || split === image.split) continue;
            const detail = await api<Detail>(`detail?id=${image.id}`);
            await api("review", {
              id: image.id,
              version: detail.image.version,
              boxes: detail.image.boxes,
              reviewed: true,
              split,
            });
            completed++;
          }
          finish(pid);
        } catch (e) {
          report(`${completed} images updated before the error. ${(e as Error).message}`);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>
        Split the <strong>{approved.length} approved images</strong> using a repeatable rule. Groups stay
        together. Boxes, classes and review status stay the same.
      </p>
      <div className="partitionInputs">
        {(["train", "val", "test"] as const).map((split) => (
          <label key={split}>
            {split === "train" ? "Training" : split === "val" ? "Validation" : "Test"} · %
            <input
              type="number"
              min={split === "test" ? 0 : 1}
              max={100}
              required
              value={ratios[split]}
              onChange={(e) => setRatios({ ...ratios, [split]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      {!valid && <p className="warning">Include training and validation. Percentages must add up to 100.</p>}
      {plan && (
        <div className="partitionPreview">
          <div className="row">
            <strong>Preview</strong>
            <div className="grow" />
            <small>
              {plan.groups} groups · {changed} changes
            </small>
          </div>
          {(["train", "val", "test"] as const).map((split) => (
            <div className="row" key={split}>
              <span>{split === "train" ? "Training" : split === "val" ? "Validation" : "Test"}</span>
              <div className="grow" />
              <strong>{plan.counts[split]}</strong>
              <small>{Math.round((plan.counts[split] / approved.length) * 100)}%</small>
            </div>
          ))}
        </div>
      )}
      <small>Pending images keep their split unless their group moves. Check the preview first.</small>
      <button className="primary" disabled={!plan || !changed || busy} type="submit">
        <Check />
        {busy ? "Applying split…" : changed ? `Update ${changed} images` : "Splits already match"}
      </button>
    </form>
  );
}

export const trainingPresets = [
  {
    id: "quick",
    name: "Quick test",
    description: "Check the workflow in a few minutes",
    epochs: 5,
    size: 320,
    batch: 8,
    patience: 5,
  },
  {
    id: "balanced",
    name: "Balanced",
    description: "Start with a reviewed dataset",
    epochs: 50,
    size: 640,
    batch: 16,
    patience: 30,
  },
  {
    id: "detail",
    name: "Small objects",
    description: "Use a higher resolution and train longer",
    epochs: 150,
    size: 960,
    batch: 8,
    patience: 50,
  },
] as const;

export function Training({
  pid,
  listing,
  finish,
  report,
  prefs,
  cloud,
  colabCli,
}: Feedback & { pid: number; listing: Listing; prefs: Preferences; cloud: boolean; colabCli?: boolean }) {
  const [model, setModel] = useState("yolo26n.pt"),
    [epochs, setEpochs] = useState(prefs.epochs),
    [size, setSize] = useState(prefs.size),
    [device, setDevice] = useState(prefs.device);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState({
    batch: prefs.batch,
    seed: 0,
    patience: 20,
    mosaic: 1,
    flip: 0.5,
    evaluate: false,
  });
  const [prepared, packageName] = useState("");
  const colab = device === "colab";
  const [delivery, setDelivery] = useState("notebook");
  const [consent, setConsent] = useState(false);
  const direct = colab && !cloud && colabCli && delivery !== "notebook";
  const [access, setAccess] = useState("checking");
  useEffect(() => {
    if (!direct) return;
    let active = true;
    setAccess("checking");
    api<{ status: string }>("colab-account", { action: "status" })
      .then((s) => {
        if (active) setAccess(s.status);
      })
      .catch(() => {
        if (active) setAccess("unavailable");
      });
    return () => {
      active = false;
    };
  }, [direct]);
  const valid = listing.images.filter((i) => i.reviewed && i.count);
  const ready = ["train", "val"].every((s) => valid.some((i) => i.split === s));
  if (prepared)
    return (
      <div className="form">
        <ColabSteps name={prepared} />
        <button type="button" className="outline" onClick={() => packageName("")}>
          Change settings
        </button>
        <button type="button" className="primary" onClick={() => finish()}>
          View activity
        </button>
      </div>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          if (colab && !direct) {
            const result = await buildPackage(await datasetFile(pid, "yolo"), {
              model,
              epochs,
              size,
              options,
            });
            const filename = `cota-${result.version}.zip`;
            download(result.data, filename);
            packageName(filename);
            return;
          }
          await api("train", {
            project: pid,
            model,
            epochs,
            size,
            device: direct ? delivery : device,
            options,
            consent: direct && consent,
          });
          finish();
        } catch (e) {
          report((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="presetField">
        <legend>Training presets</legend>
        <div className="presetGrid">
          {trainingPresets.map((preset) => (
            <button
              type="button"
              className="preset"
              key={preset.id}
              onClick={() => {
                setEpochs(preset.epochs);
                setSize(preset.size);
                setOptions((current) => ({ ...current, batch: preset.batch, patience: preset.patience }));
              }}
            >
              <strong>{preset.name}</strong>
              <small>{preset.description}</small>
              <span>
                {preset.epochs} epochs · {preset.size} px · batch {preset.batch}
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="radios">
        {!cloud && (
          <button
            type="button"
            className="outline"
            aria-pressed={!colab}
            onClick={() => {
              setConsent(false);
              setDevice(prefs.device === "colab" ? "cpu" : prefs.device);
            }}
          >
            <Cpu />
            {inStudio() ? "Linked host" : "This computer"}
          </button>
        )}
        <button
          type="button"
          className="outline"
          aria-pressed={colab}
          onClick={() => {
            setDevice("colab");
            if (!["yolo26n.pt", "yolo11n.pt"].includes(model)) setModel("yolo26n.pt");
          }}
        >
          <Cloud />
          Google Colab
        </button>
      </div>
      {colab && !cloud && colabCli && (
        <label>
          Connection method
          <select
            value={delivery}
            onChange={(e) => {
              setDelivery(e.target.value);
              if (e.target.value === "notebook" && model === "yolo26x.pt") setModel("yolo26n.pt");
              setConsent(false);
            }}
          >
            <option value="notebook">Google notebook · manual ZIP</option>
            <option value="colab-cpu">From Cota · Colab CPU</option>
            <option value="colab-t4">From Cota · NVIDIA T4 GPU</option>
          </select>
        </label>
      )}
      {direct ? (
        <div className="steps">
          <strong>
            {access === "connected"
              ? "Google Colab connected"
              : access === "checking"
                ? "Checking Google Colab…"
                : "Connect Google Colab in Settings → Connections"}
          </strong>
          <p>Keep Cota running to receive weights and metrics in Activity.</p>
          <small>
            Official starting weights only. Limit 1 GiB. Availability and charges depend on your account.
          </small>
        </div>
      ) : (
        <p>
          {colab
            ? "Download approved images, boxes and settings as a ZIP. Upload it to the notebook when ready. GPU availability varies."
            : "Cota saves a snapshot of approved images. Later edits apply to your next run."}
        </p>
      )}
      {colab && (cloud || !colabCli) && (
        <small>
          For direct training, connect Google Colab in Settings → Connections using the{" "}
          <a target="_blank" rel="noreferrer" href="https://github.com/googlecolab/google-colab-cli">
            official Colab CLI
          </a>
          .
        </small>
      )}
      <label>
        Starting model
        <select
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            if (e.target.value === "yolo26x.pt")
              setOptions((prev) => ({ ...prev, batch: Math.min(prev.batch, 4) }));
          }}
        >
          {(direct
            ? ["yolo26n.pt", "yolo26x.pt", "yolo11n.pt"]
            : colab
              ? ["yolo26n.pt", "yolo11n.pt"]
              : listing.models
          ).map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <div className="two">
        <label>
          Epochs
          <input
            required
            type="number"
            min={1}
            max={1000}
            value={epochs || ""}
            onChange={(e) => setEpochs(+e.target.value)}
          />
        </label>
        <label>
          Image size
          <select value={size} onChange={(e) => setSize(+e.target.value)}>
            {[128, 320, 640, 960, 1280].map((n) => (
              <option key={n} value={n}>
                {n} px
              </option>
            ))}
          </select>
        </label>
      </div>
      {!colab && (
        <label>
          Device
          <select value={device} onChange={(e) => setDevice(e.target.value)}>
            <option value="cpu">CPU</option>
            <option value="mps">Apple Silicon · MPS</option>
            <option value="0">NVIDIA · CUDA 0</option>
          </select>
        </label>
      )}
      <details className="advanced">
        <summary>Advanced settings</summary>
        <div className="two">
          {(
            [
              ["batch", "Batch size", 1, 128, 1],
              ["patience", "Patience", 0, 1000, 1],
              ["seed", "Seed", 0, 2147483647, 1],
              ["mosaic", "Mosaic", 0, 1, 0.05],
              ["flip", "Horizontal flip", 0, 1, 0.05],
            ] as const
          ).map(([key, title, min, max, step]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                required
                min={min}
                max={max}
                step={step}
                value={options[key]}
                onChange={(e) => setOptions({ ...options, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <small>
          Set patience to 0 to disable early stopping. Mosaic and flip are probabilities from 0 to 1.
        </small>
      </details>
      <label className="consent">
        <input
          type="checkbox"
          checked={options.evaluate}
          disabled={!valid.some((i) => i.split === "test")}
          onChange={(e) => setOptions({ ...options, evaluate: e.target.checked })}
        />
        Evaluate the best weights on the test split
      </label>
      <small>
        {valid.some((i) => i.split === "test")
          ? "Save the test split for your final model. Tuning on test results biases the estimate."
          : "Approve at least one test image with objects to enable final evaluation."}
      </small>
      <div className="trainingData">
        {(["train", "val", "test"] as const).map((split) => {
          const count = valid.filter((i) => i.split === split);
          const boxes = count.reduce((n, image) => n + image.count, 0);
          return (
            <div key={split}>
              <small>{split === "train" ? "Training" : split === "val" ? "Validation" : "Test"}</small>
              <strong>{count.length}</strong>
              <span>{boxes} boxes</span>
            </div>
          );
        })}
      </div>
      {!ready && (
        <p className="warning">
          Approve at least one image with boxes in each of the training and validation splits. You can change
          splits in the editor.
        </p>
      )}
      {direct && (
        <label className="consent warning">
          <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />I
          agree to send approved images, labels and settings to Google and use{" "}
          {delivery === "colab-t4" ? "a T4 GPU" : "CPU"} on my account. This may use compute units.
        </label>
      )}
      <button
        className="primary"
        type="submit"
        disabled={!ready || busy || (direct && (!consent || access !== "connected"))}
      >
        <Check />
        {busy
          ? "Preparing…"
          : direct
            ? "Train on Google Colab"
            : colab
              ? "Prepare Colab ZIP"
              : "Start training"}
      </button>
    </form>
  );
}
