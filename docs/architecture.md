# Inside Forklight

[简体中文](architecture.zh-CN.md) · [Back to the project](../README.md)

Forklight separates three things: model evidence, deliberate interventions, and presentation. The demo supplies illustrative evidence. The live adapter supplies actual provider responses. Both use the same branch engine.

## Read one experiment end to end

```text
                     demo.js: prepared continuation
                    /
app.js -> completion
                    \
                     server.py -> provider /v1/completions
          |
          v
       engine.js -> immutable session -> app.js -> browser
                          |
                          v
                     JSON export
```

1. Create a session with a prompt, source, sampling settings, and budget.
2. Add the initial completion as the root branch.
3. Pick a token position and one returned alternative.
4. Check the local cost against the retained path's budget.
5. Complete `prompt + retained prefix + chosen text`.
6. Create a child branch containing the retained tokens, the forced choice, and the new continuation.

The engine returns new session objects. Keeping network requests and DOM rendering outside it makes the accounting independently testable.

## The budget is an intervention ledger

A provider reports natural-log probabilities, `l = ln(p)`. At a selected position, the reference is the largest available finite logprob among the sampled token and returned alternatives:

```text
l_best = max(available logprobs)
cost   = max(0, (l_best - l_chosen) / ln(2))
```

If `p_best = 0.50` and `p_chosen = 0.125`, the cost is `log2(4) = 2` bits. Computing in log space avoids exponentiating tiny probabilities just to divide them.

Only explicit choices are charged. The automatic continuation is free. A child inherits interventions before its fork position; a choice at or after that position is replaced and its cost drops out. For example, if the parent paid two bits at position 3 and three bits at position 8, forking again at position 5 retains only the first two bits before adding the new cost. The parent remains unchanged.

The ledger describes the construction of a branch. It does not describe a probability over full outputs. In particular:

- The best visible candidate may differ from the best token in the full vocabulary.
- Candidate probabilities are not renormalized into a fake complete distribution.
- Providers may return probabilities before or after some sampling operations; cross-provider costs are not a calibrated benchmark.
- A high-probability token can still produce false or incoherent text.
- Missing probabilities are unknown, not zero. They cannot support a priced intervention.

## The small data model

A completion has this shape:

```js
{
  text: " a signal",
  tokens: [
    {
      text: " a",
      logprob: -0.4,
      alternatives: [{ text: " the", logprob: -1.1 }]
    },
    { text: " signal", logprob: -0.3, alternatives: [] }
  ],
  model: "provider-model-id",
  seed: 42,
  finish_reason: "length",
  source: "live"
}
```

The concatenated token text must equal `text` exactly. Whitespace belongs to tokens and must not be trimmed. Demo alternatives may also have `replayable`, identifying a prepared continuation. A manually selected token is marked `forced: true`; its recorded probability belongs to the decision distribution, not to a fresh measurement after intervention.

A version-1 session records `prompt`, `budget`, `temperature`, `seed`, `source`, `branches`, and `activeId`. Each branch records its `id`, `parentId`, `forkIndex`, `forcedText`, local `cost`, accumulated `totalCost`, retained `interventions`, text, tokens, model, seed, finish reason, and source. The graph is a tree of experiments, even when two branches happen to have identical text.

The exported JSON is a portable record. Import validates its structure and accounting; it is not a signed audit trail or proof that a provider produced the text. Neither the export nor the browser stores the provider API key.

## The local bridge

`server.py` uses Python's standard library. It serves the `web/` directory and two endpoints:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/config` | Reports whether live mode is configured, plus the model name and provider type. |
| `POST /api/complete` | Validates generation settings, calls the configured completion server, and normalizes its result. |

The request body is `{prompt, max_tokens, temperature, seed}`. Defaults are 64 new tokens, temperature 0.8, and seed 42; the maximum output request is 128 tokens. Credentials and the upstream base URL come from server environment variables, not browser input.

The adapter accepts classic `tokens` / `token_logprobs` / `top_logprobs` arrays and the newer `logprobs.content` structure. It rejects malformed traces, partial UTF-8 token representations, and token/text mismatches instead of creating a misleading fork. An empty completion at end of sequence is valid.

The server binds to `127.0.0.1`, restricts file access to the static directory, checks the host and origin, and limits request/response sizes and upstream wait time. These are boundaries for a local tool. The live bridge is not designed as a public, multi-user API. GitHub Pages publishes the static demo only.

## Text forks and reproducibility

The live continuation is a new completion request whose prompt ends with the alternative token's text. A tokenizer can merge that text with its neighbor. Therefore the original token IDs are not necessarily preserved, and a boundary comparison is an experiment on text prefixes, not exact model-state surgery.

Seed, temperature, model, and prompt are recorded to make the request understandable. A provider may ignore seeds or behave differently after a model update. No KV cache, RNG state, tokenizer revision, or model weights are saved. The JSON record supports inspection; exact live replay is not guaranteed.

The demo uses a finite set of authored branches. Its deterministic continuations demonstrate the interaction without inference, network access, or trained weights. The tokens there are illustrative text spans.

## Extend one layer at a time

- Add a prepared story in `web/demo.js`, preserving its explicit demo provenance.
- Add a provider response shape in `server.py` and a small mocked response test.
- Change the game rules in `web/engine.js`, with a test for the accounting invariant.
- Change presentation in `web/app.js` and the stylesheet without changing probability semantics.

Tests use Node's built-in runner and Python's `unittest`. The 38 automated tests use controlled responses and the saved Qwen sample. Separate [real-model and live-browser checks](experiments/README.md) passed with Qwen3-4B-Instruct-2507 through a temporary Transformers adapter; this does not verify other providers such as vLLM or llama.cpp. The static Qwen example stores model-derived traces, not model weights, and cannot generate new continuations without a configured endpoint. This project keeps its runtime dependency-free so the algorithm, transport, and interface remain easy to read together.
