import { ArrowRight, Check, Cloud, Cpu, Plus, Scan, Search, Trash2, Upload, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { buildPackage, ColabSteps } from "./colab";
import {
  api,
  type Config,
  computerName,
  datasetFile,
  devices,
  initial,
  kinds,
  type Listing,
  modKey,
  type Photo,
  type Project,
  type ProviderAccount,
  planPartitions,
  plural,
  type Split,
  splits,
} from "./domain";
import type { Preferences } from "./preferences";
import { download } from "./zip";

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // Closing before the dialog leaves the page returns the focus to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    // The browser focuses Close, the first button. A field is the useful place to start.
    dialog.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="row">
        <h2 id={heading}>{title}</h2>
        <button type="button" title="Close" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
type Question = { title: string; text: string; action: string; danger?: boolean };
export const Ask = createContext<(question: Question) => Promise<boolean>>(async () => false);
export function useAsk() {
  const [asked, set] = useState<Question & { answer: (accepted: boolean) => void }>();
  const ask = useCallback(
    (question: Question) =>
      new Promise<boolean>((resolve) => {
        set({
          ...question,
          answer: (accepted) => {
            set(undefined);
            resolve(accepted);
          },
        });
      }),
    [],
  );
  const dialog = asked && (
    <Modal title={asked.title} close={() => asked.answer(false)}>
      <p>{asked.text}</p>
      <div className="row wrap">
        <div className="grow" />
        <button
          type="button"
          className="outline"
          data-focus={asked.danger || undefined}
          onClick={() => asked.answer(false)}
        >
          Cancel
        </button>
        <button
          type="button"
          className={asked.danger ? "primary danger" : "primary"}
          data-focus={!asked.danger || undefined}
          onClick={() => asked.answer(true)}
        >
          {asked.action}
        </button>
      </div>
    </Modal>
  );
  return { ask, dialog };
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
  const normalized = query.trim().toLocaleLowerCase();
  const visible = actions.filter((action) =>
    `${action.title} ${action.detail || ""}`.toLocaleLowerCase().includes(normalized),
  );
  const selected = Math.min(active, Math.max(0, visible.length - 1));
  const option = (index: number) => visible[index] && `command-${visible[index].id}`;
  function move(offset: number) {
    if (!visible.length) return;
    const index = (selected + offset + visible.length) % visible.length;
    setActive(index);
    document.getElementById(option(index))?.scrollIntoView({ block: "nearest" });
  }
  return (
    <div className="commandMenu">
      <div className="find commandSearch">
        <Search />
        <input
          data-focus
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-activedescendant={option(selected)}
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
            id={option(index)}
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
      <small className="commandHint">Enter to run · Esc to close · {modKey()}K to reopen</small>
    </div>
  );
}
const shortcutGroups = (mod: string) => [
  {
    title: "Anywhere in Cota",
    rows: [
      [`${mod}K`, "Find tools and commands"],
      ["?", "Show keyboard shortcuts"],
      ["Esc", "Close the dialog or deselect a box"],
    ],
  },
  {
    title: "In the editor",
    rows: [
      ["← →", "Previous or next image"],
      ["← ↑ → ↓", "Move the selected box 1 px · Hold Shift for 10 px"],
      ["B", "Draw a box"],
      ["1–9", "Set the class for the selected box or the next one"],
      [`${mod}D`, "Duplicate the selected box"],
      ["Delete", "Delete the selected box"],
      ["H", "Show or hide suggestions"],
      ["Enter", "Approve and next"],
      [`${mod}S`, "Save draft"],
      [`${mod}Z`, "Undo · Hold Shift to redo"],
    ],
  },
];
export function ShortcutGuide() {
  return (
    <div className="shortcutGuide">
      {shortcutGroups(modKey()).map((group) => (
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
export const sources = [
  ["upload", "Import images"],
  ["library", "Browse image library"],
  ["zip", "Import labeled ZIP"],
  ["video", "Extract video frames"],
  ["drone", "Import an orthophoto"],
  ["blank", "Add images later"],
] as const;
export type Source = (typeof sources)[number][0];
const goals: { title: string; hint: string; labels: string; source: Source; advice: string }[] = [
  {
    title: "Blank project",
    hint: "Define your own classes and workflow.",
    labels: "",
    source: "blank",
    advice: "",
  },
  {
    title: "Wildlife surveys",
    hint: "Count animals in camera-trap images.",
    labels: "Deer\nFox\nWild boar",
    source: "upload",
    advice: "Keep frames from one camera event together. ",
  },
  {
    title: "Drone mapping",
    hint: "Find tree crowns in aerial imagery.",
    labels: "Pine\nSpruce\nBroadleaf",
    source: "drone",
    advice: "Tile each flight separately to prevent overlap across splits. ",
  },
  {
    title: "Traffic monitoring",
    hint: "Locate people and vehicles.",
    labels: "Person\nCar\nTruck\nBicycle",
    source: "upload",
    advice: "Keep adjacent frames in one split. ",
  },
  {
    title: "Quality inspection",
    hint: "Mark visible defects for review.",
    labels: "Scratch\nCrack\nDent",
    source: "upload",
    advice: "Include clean examples and review them as negatives. ",
  },
  {
    title: "Existing dataset",
    hint: "Bring labeled images from YOLO or COCO.",
    labels: "",
    source: "zip",
    advice: "",
  },
];
const classList = (text: string) =>
  text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
export function ProjectSetup({ finish, report, start }: Feedback & { start: (source: Source) => void }) {
  const [step, go] = useState(0),
    [goal, pick] = useState(goals[0]),
    [name, setName] = useState(""),
    [labels, setLabels] = useState(""),
    [busy, setBusy] = useState(false);
  const [source, choose] = useState<Source>("upload");
  const classes = classList(labels);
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
            {goals.map((option) => (
              <button
                type="button"
                key={option.title}
                onClick={() => {
                  pick(option);
                  setName(option.labels && option.title);
                  setLabels(option.labels);
                  choose(option.source);
                  go(1);
                }}
              >
                <b>{option.title}</b>
                <small>{option.hint}</small>
              </button>
            ))}
          </div>
        </>
      ) : step === 1 ? (
        <>
          <h3>{goal.title}</h3>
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
            {goal.source === "zip"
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
            <select value={source} onChange={(e) => choose(e.target.value as Source)}>
              {sources.map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <p>
            {goal.advice}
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

export function ClassesForm({ project, finish, report }: Feedback & { project: Project }) {
  const [labels, setLabels] = useState(project.labels.join("\n"));
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("labels", { labels: classList(labels), project: project.id });
          finish(project.id);
        } catch (e) {
          report((e as Error).message);
        }
      }}
    >
      <label>
        Classes
        <textarea rows={5} value={labels} required onChange={(e) => setLabels(e.target.value)} />
      </label>
      <p>One class per line. Use = to add model aliases, for example Vehicle=car=truck.</p>
      <p>Keep existing names and their order. You can edit aliases and append new classes.</p>
      <button className="primary" type="submit">
        Save classes
        <ArrowRight />
      </button>
    </form>
  );
}

export function ImportForm({
  pid,
  finish,
  report,
  refresh,
}: Feedback & { pid: number; refresh: () => void }) {
  const [batch, setBatch] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number>();
  const [result, setResult] = useState("");
  const [failures, setFailures] = useState<string[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function upload() {
    let duplicates = 0;
    const failed: string[] = [];
    setProgress(0);
    for (const [i, file] of files.entries()) {
      try {
        const query = new URLSearchParams({ project: String(pid), name: file.name, batch: batch.trim() });
        const row = await api<{ duplicate: boolean }>(`upload?${query}`, file);
        if (row.duplicate) duplicates++;
      } catch (e) {
        failed.push(`${file.name} · ${(e as Error).message}`);
      }
      if (live.current) setProgress(i + 1);
    }
    if (!live.current) {
      refresh();
      return;
    }
    if (duplicates || failed.length) {
      setResult(
        `${plural(files.length - duplicates - failed.length, "image")} added · ${plural(duplicates, "duplicate")} skipped · ${failed.length} failed`,
      );
      setFailures(failed);
      report("");
    } else finish();
  }
  return (
    <div className="form">
      <label className="drop">
        <Upload size={24} />
        {files.length ? `${plural(files.length, "image")} selected` : "Choose images"}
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
          <p role="status">{result}</p>
          {!!failures.length && (
            <ul className="failures">
              {failures.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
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

const visionModels: Partial<Record<Config["kind"], [string, string][]>> &
  Record<"qdivzero" | "nan", [string, string][]> = {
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
  openai: "gpt-6.1-terra",
  anthropic: "claude-sonnet-5-6",
  gemini: "gemini-3.8-flash",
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
  const base = visionModels[kind];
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
      {!!models?.length && (
        <small>{plural(models.length, "account model")} · Check image support before running.</small>
      )}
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
  configs,
  setConfigs,
  listing,
  start,
  hasPhoto,
  accounts = {},
}: {
  configs: Config[];
  setConfigs: (cfg: Config[]) => void;
  listing: Listing;
  start: (scope: string) => Promise<void>;
  hasPhoto: boolean;
  accounts?: Partial<Record<Config["kind"], ProviderAccount>>;
}) {
  const [scope, setScope] = useState(hasPhoto ? "current" : "pending");
  const [busy, setBusy] = useState(false);
  const enabled = configs.filter((c) => c.enabled);
  const external = enabled.filter((c) => c.kind !== "yolo");
  const count =
    scope === "current"
      ? Number(hasPhoto)
      : scope === "all"
        ? listing.images.length
        : listing.images.filter((i) => !i.reviewed).length;
  function update(id: string, patch: Partial<Config>) {
    setConfigs(configs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function managed(config: Config) {
    const account = accounts[config.kind];
    return !!account?.configured && account.models.includes(config.model);
  }
  function addAccount(kind: Config["kind"]) {
    const models = accounts[kind]?.models ?? [];
    // Account catalogs start with whatever the provider lists first, often a text-only model.
    const known = [examples[kind], ...(visionModels[kind] ?? []).map(([id]) => id)];
    const model = known.find((id) => models.includes(id)) ?? models[0] ?? examples[kind];
    setConfigs([...configs, { ...initial, id: crypto.randomUUID(), kind, model }]);
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await start(scope);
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
              {Object.entries(kinds).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
            {configs.length > 1 && (
              <button
                type="button"
                title="Remove connection"
                onClick={() => setConfigs(configs.filter((x) => x.id !== c.id))}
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
                    {[...new Set([c.model, ...listing.models])].map((m) => (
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
                    placeholder={managed(c) ? "Leave blank to use the saved key" : "Kept until you reload"}
                  />
                </label>
                {managed(c) && (
                  <small className="accountReady">
                    <Check /> Connected on {computerName()}. The saved key stays there.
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
              setConfigs([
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
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          {hasPhoto && <option value="current">Current image</option>}
          <option value="pending">All pending images</option>
          <option value="all">Entire project</option>
        </select>
      </label>
      {external.length > 0 && (
        <p className="warning">
          These services receive copies of your images and class names. Charges may apply. Keys typed here are
          cleared when you reload.
        </p>
      )}
      <button className="primary" disabled={busy || !enabled.length || !count} type="submit">
        <Scan />
        Auto-label {plural(count, "image")}
        {enabled.length > 1 && ` with ${enabled.length} models`}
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
  const moves = approved.flatMap((image) => {
    const split = plan?.assignments.get(image.id);
    return split && split !== image.split ? [{ id: image.id, version: image.version, split }] : [];
  });
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await api("studio", { project: pid, action: "assign_split", confirm: true, images: moves });
          finish(pid);
        } catch (e) {
          report((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <p>
        Split the <strong>{plural(approved.length, "approved image")}</strong> using a repeatable rule. Groups
        stay together. Boxes, classes and review status stay the same.
      </p>
      <div className="partitionInputs">
        {(["train", "val", "test"] as const).map((split) => (
          <label key={split}>
            {splits[split]} · %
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
              {plural(plan.groups, "group")} · {plural(moves.length, "change")}
            </small>
          </div>
          {(["train", "val", "test"] as const).map((split) => (
            <div className="row" key={split}>
              <span>{splits[split]}</span>
              <div className="grow" />
              <strong>{plan.counts[split]}</strong>
              <small>{Math.round((plan.counts[split] / approved.length) * 100)}%</small>
            </div>
          ))}
        </div>
      )}
      <small>
        Pending images keep their split unless their group moves. Studio → Versions keeps the current split.
      </small>
      <button className="primary" disabled={!moves.length || busy} type="submit">
        <Check />
        {busy
          ? "Applying split…"
          : moves.length
            ? `Move ${plural(moves.length, "image")}`
            : approved.length
              ? "Splits already match"
              : "Approve images first"}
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
  colabCli,
  available = ["cpu"],
}: Feedback & {
  pid: number;
  listing: Listing;
  prefs: Preferences;
  colabCli?: boolean;
  available?: string[];
}) {
  const local = available.includes(prefs.device) ? prefs.device : "cpu";
  const [model, setModel] = useState("yolo26n.pt"),
    [epochs, setEpochs] = useState(prefs.epochs),
    [size, setSize] = useState(prefs.size),
    [device, setDevice] = useState(prefs.device === "colab" ? "colab" : local);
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
  const direct = colab && colabCli && delivery !== "notebook";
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
  const approved = listing.images.filter((i) => i.reviewed);
  const valid = approved.filter((i) => i.count);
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
              aria-pressed={
                epochs === preset.epochs &&
                size === preset.size &&
                options.batch === preset.batch &&
                options.patience === preset.patience
              }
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
        <button
          type="button"
          className="outline"
          aria-pressed={!colab}
          onClick={() => {
            setConsent(false);
            setDevice(local);
          }}
        >
          <Cpu />
          On {computerName()}
        </button>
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
          On Google Colab
        </button>
      </div>
      {colab && colabCli && (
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
            <option value="notebook">Google notebook · Upload a ZIP</option>
            {["colab-cpu", "colab-t4"].map((id) => (
              <option key={id} value={id}>
                {devices[id]}
              </option>
            ))}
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
      {colab && !colabCli && (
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
            {available.map((id) => (
              <option key={id} value={id}>
                {devices[id]}
              </option>
            ))}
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
          const images = approved.filter((i) => i.split === split);
          const boxes = images.reduce((n, image) => n + image.count, 0);
          return (
            <div key={split}>
              <small>{splits[split]}</small>
              <strong>{images.length}</strong>
              <span>{plural(boxes, "box", "boxes")}</span>
            </div>
          );
        })}
      </div>
      {!ready && (
        <p className="warning">
          Approve at least one image with boxes in the training split and one in validation. Use Split dataset
          to assign them.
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
