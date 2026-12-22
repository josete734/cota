# Model connections

Save provider accounts in [**Settings → Connections**](#saved-accounts), then open **Auto-label** in a project. Enable up to six models and choose **Current image**, **All pending images** or **Entire project**. Start with one image to check box quality and cost. Cota runs up to four prediction jobs and one training job concurrently.

| Connection | Settings |
| --- | --- |
| Local YOLO | Choose trusted detection weights and set a confidence threshold. Cota downloads missing official starting weights on demand. |
| QDivZero | Choose a preset or enter a supported vision model ID. Check the plan for the selected prefix before using credits. |
| NaN | Use an inference key. Cota rejects platform tokens and flags responses that identify a different model. |
| OpenAI, Gemini, Anthropic | Choose an image-capable model available to your account. |
| OpenAI compatible | Enter the full chat completions URL, for example `http://127.0.0.1:11434/v1/chat/completions`. |
| HTTP detector | Provide a model name and a URL that implements the [detector contract](#http-detector). |

Local YOLO runs on the computer running Cota. For remote inference, that computer sends the class names and a JPEG copy with a long edge of at most 1,800 pixels. Remote endpoints require HTTPS. Local loopback also accepts HTTP. Only use trusted endpoints. Requests already sent can finish and incur charges after cancellation.

## Saved accounts

Open **Settings → Connections**, choose **Connect** next to QDivZero, NaN, OpenAI, Anthropic or Gemini and paste an inference key. Cota fetches the models of that account. To restrict the list, turn off **Fetch all available models on save** and enter one model ID per line. Catalogs can include text-only models. Fetching requests only their names, so verify access by labeling a single image.

Choose **Manage** to edit the model list or replace a key. Leave the key blank to keep the saved one. **Disconnect** removes the account from the computer for every device and agent. It does not revoke the key at the provider or cancel jobs in progress. Devices paired over the [local network](SETUP.md#private-network) can use these accounts but not change them.

You can also enter a key in **Auto-label** for a single session. It stays in the tab and in the running job’s memory. Reloading the page clears it.

### Accounts file

Connections writes `providers.json` in [Cota’s support folder](MCP.md#files-on-the-computer), readable only by you. Edit it yourself if you prefer a terminal. This creates the file on macOS. On Linux, use `$HOME/.cota-studio` as the folder.

```sh
account_dir="$HOME/Library/Application Support/Cota"
mkdir -p "$account_dir"
touch "$account_dir/providers.json"
chmod 600 "$account_dir/providers.json"
```

Keep any existing accounts you still need. Replace these placeholders with your own values.

```json
{
  "nan": {
    "key": "REPLACE_WITH_INFERENCE_KEY",
    "models": ["glm5.3-flash"]
  },
  "qdivzero": {
    "key": "REPLACE_WITH_API_KEY",
    "models": ["unlimited:qwen/qwen-3.8-27b"]
  }
}
```

Supported account names are `nan`, `qdivzero`, `openai`, `anthropic` and `gemini`. Each requires a key and a nonempty model allowlist. Cota rejects symlinks, files readable by other users and files over 512,000 bytes. Reload Cota after editing the file.

The browser receives only the provider names and allowed model IDs. The server supplies a key only when the model matches the allowlist and no manual key was supplied. The saved model selection excludes API keys.

Keep credentials out of model IDs, URLs, issue reports and MCP requests. Anyone with access to this workspace can request predictions through its saved accounts.

## Compare suggestions

Choose **Compare latest results** to view the latest run for each provider and model name. Two sources agree when they predict the same class and their boxes reach at least 0.50 intersection over union (IoU). The agreement count measures overlap. Different models can miss the same object, and their confidence scores can be calibrated differently.

Filter by agreement or confidence, then inspect the remaining boxes. A confidence filter hides unscored predictions. **Accept without duplicates** skips repeated prediction references and same-class boxes with IoU of at least 0.65 against an existing selection. Review missed objects before approving the image.

## HTTP detector

Cota sends a JSON `POST` with `model`, `labels` and `image`. The image is a base64-encoded JPEG without a data URL prefix. A manual key, if supplied, goes in the Bearer authorization header.

```json
{"model":"road-signs","labels":["Stop","Yield"],"image":"BASE64_JPEG"}
```

Return JSON with a `boxes` array. Use the top-left corner and width and height as fractions of the image dimensions. All boxes must fit inside the image. An optional score ranges from zero to one.

```json
{"boxes":[{"label":"Stop","x":0.1,"y":0.2,"w":0.3,"h":0.5,"score":0.91}]}
```

Return `{"boxes":[]}` for an empty scene. Cota reports invalid detections as errors. Conversational adapters use a separate `[ymin, xmin, ymax, xmax]` convention on a 0–1000 scale and convert the result internally.

[Review and export a dataset](DATASETS.md) · [Connect an agent](MCP.md) · [Home](../README.md)
