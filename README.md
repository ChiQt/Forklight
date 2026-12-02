# Forklight

**How much surprise does it take to change a story?**

[Live demo](https://chiqt.github.io/Forklight/) · [简体中文](README.zh-CN.md) · [How it works](docs/architecture.md) · [MIT license](LICENSE)

Forklight is a small, interactive laboratory for language-model continuations. Inspect a token, choose a less likely alternative, and spend a few **detour bits** to send the story somewhere else. Keep the original, compare branches, and export the experiment.

The creative challenge: change the mood of a tiny science-fiction story within an eight-bit intervention budget. You decide whether the result works; the app does not pretend to measure creativity.

![Forklight's browser interface with a branching story, detour budget, and token alternatives](docs/preview.png)

### Try it

**[Open the playground](https://chiqt.github.io/Forklight/)** — no installation or account needed. The public site includes the interactive story demo and the recorded Qwen experiment.

To run locally, use Python 3.10+ and a modern browser. No `pip install`, API key, model download, or frontend build is needed for the demo.

```sh
python server.py
```

Open [localhost:8787](http://127.0.0.1:8787).

1. Pick a story and read its creative mission.
2. Select a highlighted token to inspect its alternatives.
3. Choose an alternative within the remaining budget.
4. Compare the new continuation with the original, then export the session as JSON.

**The included demo is hand-authored.** Its text, token boundaries, and probabilities are illustrative fixtures, not measurements from a trained model. Only explicitly marked live sessions contain provider responses. Demo branches are a finite collection of prepared continuations; changing seed or temperature does not change them. The interface supports English and Chinese; the three included stories are in English.

### Inspect a real model run

Click **Real Qwen example** to load a recorded **Qwen3-4B-Instruct-2507** experiment, including real token probabilities and a ` paper` → ` parchment` intervention costing **5.4101 bits**. The saved root and new continuation each contain 48 tokens, generated at temperature 0.8 with seed 42. You can inspect and compare these paths on the static site; generating another branch requires a configured model endpoint. The JSON is a recording, not a bundled model.

The [experiment notes and raw traces](docs/experiments/README.md) distinguish this capture from the separate successful live browser check. Verification used a temporary Transformers text-completion adapter; it does **not** establish tested compatibility with vLLM or llama.cpp servers. The `live` source label in the recording identifies model-derived data, not an active connection.

### A small idea, made inspectable

| Piece | What it adds |
| --- | --- |
| Detour budget | Makes a generation intervention a tangible tradeoff: how unlikely a choice will you spend your budget on? |
| Branch history | Preserves the original and each explored continuation. |
| Token inspection | Shows the chosen token and available alternatives without inventing missing probabilities. |
| Session export | Keeps the prompt, generation settings, branch text, and intervention costs together. |
| Two execution modes | Static demo for sharing; a local Python bridge for real completion models. |

For a candidate with probability `p`, relative to the highest visible probability `p_best` among the sampled token and returned alternatives:

```text
cost = max(0, log2(p_best / p))
     = max(0, (best_logprob - candidate_logprob) / ln(2))
```

A choice half as likely costs one bit; a choice eight times less likely costs three. The budget counts manual detours retained in a branch. Generated continuation tokens do not spend it. The reference is the best *returned* candidate, which may not be the best token in the entire vocabulary.

This is a local probability ratio, not a semantic distance, factuality score, or the probability of the completed story. See [the math and data flow](docs/architecture.md).

### Use a real model

Run a model server that supports **text completions with token log probabilities**, such as a compatible [llama.cpp server](https://github.com/ggml-org/llama.cpp/tree/master/tools/server). Forklight calls `POST /v1/completions`; a chat-only endpoint is insufficient.

Set the model name to the identifier accepted by your server. The examples assume that server is already running on port 8080.

**PowerShell**

```powershell
$env:FORKLIGHT_BASE_URL = "http://127.0.0.1:8080/v1"
$env:FORKLIGHT_MODEL = "your-model-id"
# Only if the provider requires authentication:
# $env:FORKLIGHT_API_KEY = "your-key"
python server.py
```

**macOS / Linux**

```sh
export FORKLIGHT_BASE_URL="http://127.0.0.1:8080/v1"
export FORKLIGHT_MODEL="your-model-id"
# Only if the provider requires authentication:
# export FORKLIGHT_API_KEY="your-key"
python server.py
```

Open the app and switch to live mode. Keys stay in the server process; the browser does not need them. Prompts are sent to the configured provider in live mode. Exported sessions contain your prompt and generated text, so review them before sharing.

| Setting | Default / behavior |
| --- | --- |
| `FORKLIGHT_BASE_URL` | `http://127.0.0.1:8080/v1` |
| `FORKLIGHT_MODEL` | Unset; live mode is disabled until configured |
| `FORKLIGHT_API_KEY` | Optional bearer credential |
| `python server.py --port 9000` | Change the local app port; default is 8787 |

The bridge accepts temperatures from 0 to 2 and at most 128 new tokens per request. It recognizes classic completion logprobs and the `logprobs.content` shape used by newer compatible servers. Provider support for logprobs, seeds, and token boundaries still varies.

**A fork resubmits text.** Forklight sends the original prompt, the retained prefix, and your chosen token text as the next prompt. The provider may tokenize that text differently. This is not forced decoding by token ID. Reusing a seed records the intended sampling setting; it does not guarantee identical output across servers, model revisions, or hardware.

### Put the demo on GitHub Pages

The entire public demo lives in `web/`. It needs no backend, secrets, or build step.

1. Push this project to your GitHub repository.
2. Under **Settings → Pages → Build and deployment**, choose **GitHub Actions**.
3. Under **Actions → Deploy demo to Pages**, run the workflow on `main`, or push a change to `web/` on `main`.

The workflow publishes only `web/`. Changes to that directory or the Pages workflow on `main` deploy automatically; manual runs are also supported. The published demo is at **[chiqt.github.io/Forklight](https://chiqt.github.io/Forklight/)**. A Pages deployment offers the illustrative demo and recorded Qwen example; use the local Python app for new live model requests. See [GitHub's custom workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) for repository settings.

### Read the code

```text
web/engine.js       branch state, probability costs, session validation
web/demo.js         original, explicitly illustrative story fixtures
web/app.js          browser interactions and rendering
web/index.html     page structure
web/style.css      visual design
server.py          static serving and the optional completion bridge
tests/             data-engine and mocked-provider tests
docs/              English and Chinese implementation notes
```

Start with `engine.js`, follow one fork through `app.js`, then read `server.py`. The code aims for the qualities we enjoy in Karpathy's educational projects: small functions, visible arithmetic, plain data, and comments about the reasoning. There is no framework layer to learn before reaching the interesting part.

Run the checks with Node.js 22+ and Python 3.10+:

```sh
node --test tests/engine.test.mjs
python -m unittest discover -s tests
```

The **38 automated tests** (14 Node.js, 24 Python) cover branch accounting, recorded-sample integrity, and the adapter with controlled provider responses. A separate real Qwen run verified the trace and fork; a [live browser check](docs/experiments/browser-verification.json) generated a 64-token root, inspected five alternatives, completed the intervention, and preserved the original without browser runtime errors. These checks used the temporary Transformers adapter described in the experiment notes. Other model servers remain unverified; reproducing live generation requires your own configured endpoint.

### Context and scope

Token visualizations and branching generation already exist. [Transformer Explainer](https://github.com/poloclub/transformer-explainer) teaches Transformer internals interactively; [Multiverse](https://github.com/gfxroy/multiverse) explores alternative completions through logprobs. Forklight concentrates on a smaller creative experiment: **probability-priced interventions, a finite budget, and an inspectable branching record**, in a dependency-free runtime. It does not claim to have invented branching generation.

[nanoGPT](https://github.com/karpathy/nanoGPT) and [micrograd](https://github.com/karpathy/micrograd) inform the preference for readable, direct code. Forklight is independently implemented and is not affiliated with those projects.

Built by [ChiQt](https://github.com/ChiQt). Code and included original demo fixtures are released under the [MIT license](LICENSE).
