"""Operations shared by the browser and the stdio agent connector."""

import hashlib
import json
from . import agent, arena, doctor, insights, vision, media, deploy, search
from .store import Invalid, clean, require


def plan(state, args):
    health = doctor.audit(state)
    goal = clean(args.get("goal", "Train an object detector"), 500)
    budget = args.get("limit", 24)
    require(type(budget) is int and 1 <= budget <= 100, "Use a batch of 1 to 100 images.")
    steps = []

    def add(tool, text, **params):
        steps.append(
            dict(tool="cota_" + tool, instruction=text, arguments=dict(project=state["id"], **params))
        )

    if not health["images"]:
        add("import_preview", "Inspect your import folder.", path=".")
    add("audit_dataset", "Check split coverage, annotations and data gaps.")
    add("find_duplicates", "Review similar frames across splits before training.")
    n = min(budget, sum(not i["reviewed"] and i["split"] != "test" for i in state["images"]))
    if n:
        add("active_learning", f"Select up to {n} diverse pending images for review.", limit=n)
    if health["trainOnly"]:
        add("suggest_split", "Preview training and validation swaps. Keep test images locked.")
    if not health["canTrain"]:
        notes = "Approve boxes in both training and validation before running the training steps."
    else:
        notes = "Review coverage warnings and verify that related captures share a split."
    high = any(term in goal.casefold() for term in ("drone", "dron", "aerial", "small", "tiny", "pequeñ"))
    quick = any(term in goal.casefold() for term in ("quick", "smoke", "rápid", "prueba"))
    recipe = dict(
        model="yolo26n.pt",
        epochs=1 if quick else 30,
        size=320 if quick else 960 if high else 640,
        device="cpu",
        options=dict(batch=2, seed=0, evaluate=False),
    )
    if high:
        recipe["options"]["tile"] = 640
    add("create_version", "Freeze the reviewed dataset before training.", name="Training baseline")
    add("train", "Run a local baseline after approval.", **recipe)
    add("jobs", "Track progress. Compare validation results before evaluating the test set.")
    token = hashlib.sha256(
        json.dumps([health["revision"], goal, budget, recipe], sort_keys=True).encode()
    ).hexdigest()[:20]
    return dict(
        goal=goal,
        revision=token,
        steps=steps,
        canTrain=health["canTrain"],
        imageEpochs=sum(i["split"] == "train" and i["reviewed"] for i in state["images"]) * recipe["epochs"],
        warnings=notes,
        selected=n,
        remoteCalls=0,
        recipe=recipe,
    )


def dispatch(ws, queue, args):
    action = args["action"]
    pid = args["project"]
    require(type(pid) is int and pid > 0, "Invalid project.")
    confirmed = args.get("confirm") is True
    if action in (
        "run_arena",
        "inspect_failures",
        "apply_split",
        "assign_split",
        "remove_images",
        "delete_project",
        "batch_review",
        "restore_version",
        "create_version",
        "cancel_job",
        "train_matrix",
        "predict",
        "export_model",
        "label_by_example",
        "propagate_labels",
        "segment",
        "benchmark",
        "execute_pipeline",
        "semantic_search",
        "resume_job",
        "start_inference",
        "infer",
        "stop_inference",
    ):
        require(confirmed, "Confirm this operation before proceeding.")
    if action in ("versions", "create_version", "restore_version", "diff_versions"):
        return doctor.versions(ws, pid, action, args)
    if action == "apply_split":
        return doctor.apply_split(ws, pid, args)
    if action == "assign_split":
        return doctor.assign_split(ws, pid, args)
    if action == "remove_images":
        return doctor.remove_images(ws, pid, args["ids"])
    if action == "delete_project":
        return ws.delete(pid)
    if action in ("preview_review", "batch_review"):
        return doctor.review_batch(ws, pid, args["edits"], action == "batch_review")
    if action == "view_image":
        return vision.render(ws, pid, {**args, "ids": [args["id"]]})
    if action == "contact_sheet":
        return vision.render(ws, pid, args)
    if action == "estimate_cost":
        selected = queue.selection(pid, args["scope"], args.get("id"))
        return agent.estimate(args["configs"], len(selected), args.get("budget", {}))
    if action == "get_progress":
        ids = args["jobs"]
        require(
            isinstance(ids, list)
            and 1 <= len(ids) <= 32
            and all(type(i) is int for i in ids)
            and len(set(ids)) == len(ids),
            "Choose up to 32 distinct jobs.",
        )
        with ws.db() as db:
            rows = [
                dict(row)
                for row in db.execute(
                    "SELECT id,kind,status,done,total,errors FROM jobs WHERE project=? ORDER BY id", (pid,)
                )
                if row["id"] in ids
            ]
        require(len(rows) == len(ids), "Unknown jobs in this project.")
        terminal = {"stopped", "error", "partial", "done"}
        return dict(
            jobs=rows,
            finished=sum(r["status"] in terminal for r in rows),
            successful=sum(r["status"] == "done" for r in rows),
            total=len(rows),
        )
    if action in ("job_status", "cancel_job"):
        with ws.db() as db:
            row = db.execute("SELECT * FROM jobs WHERE project=? AND id=?", (pid, args["job"])).fetchone()
            require(row, "Job not found in this project.")
        if action == "cancel_job":
            queue.stop(row["id"])
            return dict(job=row["id"], requested=True)
        return dict(row)
    if action == "resume_job":
        return queue.resume_local(pid, args["job"])
    if action in ("start_inference", "inference_status", "infer", "stop_inference"):
        return deploy.inference(queue, pid, args)
    if action in ("benchmark", "export_model"):
        return deploy.schedule(queue, pid, args)
    if action == "deployment_status":
        return deploy.status(ws, pid, args["job"])
    if action in ("arena_report", "inspect_failures"):
        return arena.report(ws, pid, args)
    if action == "run_metrics":
        return insights.read_run(ws, pid, args["job"])
    if action == "compare_runs":
        ids = args["jobs"]
        require(
            isinstance(ids, list) and 2 <= len(ids) <= 8 and len(set(ids)) == len(ids),
            "Choose 2 to 8 distinct runs.",
        )
        results = []
        for job in ids:
            r = insights.read_run(ws, pid, job)
            require(r["config"] and r["validation"], "Only completed validation runs can be compared.")
            results.append(dict(job=job, config=r["config"], metrics=r["validation"]))
        versions = {r["config"].get("version") for r in results}
        comparable = len(versions) == 1 and None not in versions
        return dict(
            sameDataset=comparable,
            runs=results,
            best=max(results, key=lambda x: x["metrics"].get("map") or 0)["job"] if comparable else None,
        )
    if action == "predict":
        ids = args["ids"]
        model = args["model"]
        cfg = dict(
            kind="yolo", model=model, confidence=args.get("confidence", 0.25), tile=args.get("tile", False)
        )
        return dict(jobs=queue.predict(pid, [cfg], "selection", ids))
    if action == "train_matrix":
        recipes = args["recipes"]
        require(isinstance(recipes, list) and 1 <= len(recipes) <= 4, "Choose one to four recipes.")
        runs = []
        for recipe in recipes:
            require(
                isinstance(recipe, dict)
                and recipe.get("device") in ("mps", "cpu", "0")
                and type(recipe.get("epochs")) is int
                and 1 <= recipe["epochs"] <= 200,
                "Use local devices and 1 to 200 epochs per run.",
            )
            runs.append(
                {k: recipe[k] for k in ("model", "epochs", "size", "device", "options") if k in recipe}
            )
        return dict(jobs=queue.matrix(pid, runs))
    with ws.db() as db:
        db.execute("BEGIN")
        state = doctor.load(db, pid)
    if action in ("label_by_example", "propagate_labels"):
        return media.prompt_job(queue, state, action, args)
    if action == "improvement_plan":
        return arena.improvement(ws, state, args)
    if action == "run_arena":
        return arena.schedule(queue, state, args)
    if action == "segment":
        return media.segment(ws, state, args)
    if action == "audit_dataset":
        return doctor.audit(state)
    if action == "suggest_split":
        return doctor.suggest(state, args.get("limit", 6))
    if action == "execute_pipeline":
        frozen = ws.snapshot(pid, include_pending=True)
        proposal = plan(frozen, args)
        require(proposal["revision"] == args["revision"], "Plan changed. Preview the pipeline again.")
        require(proposal["canTrain"], "Approve training and validation examples first.")
        with ws.db() as db:
            db.execute("BEGIN IMMEDIATE")
            current = doctor.load(db, pid)
            require(doctor.revision(current) == doctor.revision(frozen), "Dataset changed. Preview again.")
            checkpoint = doctor.save(db, current, "Before pipeline training")
        frozen["images"] = [r for r in frozen["images"] if r["reviewed"]]
        return dict(checkpoint=checkpoint, jobs=queue.matrix(pid, [proposal["recipe"]], snapshot=frozen))
    if action == "plan_pipeline":
        return plan(state, args)
    if action in ("find_duplicates", "find_similar"):
        if action == "find_similar":
            require(type(args.get("id")) is int, "Choose a reference image.")
        return vision.neighbors(ws, state, args)
    if action == "semantic_search":
        return search.semantic(ws, state, args)
    if action == "cluster_images":
        return search.cluster(ws, state, args)
    if action == "find_label_errors":
        return doctor.label_errors(state)
    if action == "repair_preview":
        return doctor.repairs(state, args)
    if action == "active_learning":
        return vision.acquisition(ws, state, args)
    if action in ("consensus", "evaluate_model"):
        layers = vision.predictions(ws, pid, args.get("jobs", []))
        if action == "evaluate_model":
            return vision.evaluate(state, layers, args.get("split", "val"))
        iid = args["id"]
        image = next((r for r in state["images"] if r["id"] == iid), None)
        require(image and layers[iid], "No predictions for this image and selection.")
        samples = [i for i in state["images"] if i["id"] != iid]
        stats = vision.evaluate(dict(images=samples), layers, "train")
        reliability = {model["source"]: model["classes"] for model in stats["models"]}
        return dict(
            id=iid,
            version=image["version"],
            models=len(layers[iid]),
            boxes=vision.consensus(layers[iid], reliability, args.get("votes", 2)),
        )
    raise Invalid("Unknown studio operation.")
