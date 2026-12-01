# Recorded Qwen experiment / Qwen 实测记录

These files contain an actual root completion and a forced-text continuation from
**Qwen3-4B-Instruct-2507**, not the handcrafted story demo.

这些文件保存了 **Qwen3-4B-Instruct-2507** 的真实初始续文和替换文本后的续文，
与界面中的人工编写故事演示不同。

| File / 文件 | Contents / 内容 |
| --- | --- |
| [verification.json](verification.json) | Model/runtime, prompt, sampling settings, fork position and checks / 模型环境、提示词、采样参数、分岔位置与检查结果 |
| [root-trace.json](root-trace.json) | Original normalized response with token log probabilities / 初始响应及 token 对数概率 |
| [fork-trace.json](fork-trace.json) | Newly generated tail after the forced candidate; excludes the inherited prefix / 替换候选之后新生成的尾部，不含继承前缀 |
| [browser-verification.json](browser-verification.json) | Separate end-to-end live browser verification / 独立的实时浏览器端到端验证 |
| [qwen-session.json](../../web/examples/qwen-session.json) | Importable root-and-fork session used by the app's **Real Qwen example** button / 界面「真实 Qwen 示例」按钮加载的完整实验 |

The check used a local Transformers adapter and the repository's `server.complete`
normalizer. It generated 48 tokens, replaced ` paper` with ` parchment` at zero-based
index 4, and generated another 48 tokens. The detour cost was approximately
**5.4101 bits**. Both traces reconstructed their returned text exactly, the
original response remained unchanged, and the new path retained the prefix.

测试通过本地 Transformers 适配器调用模型，再经过仓库的 `server.complete`
规范化函数。模型首先生成 48 个 token，在从零开始计数的第 4 个位置把
` paper` 替换为 ` parchment`，然后再生成 48 个 token。绕路代价约为
**5.4101 bits**。两条记录的 token 均可精确拼接回响应文本，原响应没有被修改，
新路线保留了替换位置之前的文本。

A separate live browser check generated a 64-token root, displayed five model
alternatives at the intervention, completed the same word substitution, and
matched the displayed budget to the recorded logprobs. Comparison preserved the
original response; no browser runtime exceptions occurred. This was a separate
run from the 48-token capture above.

另一次实时浏览器测试生成了含 64 个 token 的初始输出，在干预位置显示五个模型候选，
完成同一词语替换，并确认界面预算与记录的 logprobs 一致。比较视图保留了原文，
浏览器未出现运行时异常。这与上面的 48-token 采集是不同的两次执行。

Both checks used a **temporary Transformers text-completion shim**, not vLLM or
llama.cpp. They verify this adapter path through Forklight; they do not establish
compatibility with those other servers. The static example can inspect and
compare saved paths without running a model. Its `live` source records provenance,
not current connectivity. A new continuation still requires a model endpoint.

两项验证均使用**临时 Transformers 文本补全适配器**，没有使用 vLLM 或 llama.cpp。
验证范围是该适配器通过 Forklight 的完整调用路径，不代表其他服务已经兼容性实测。
静态样例无需运行模型即可检查和比较已有路径；其中 `live` 标记说明数据来源，
不代表当前连接状态。生成新的续文仍需要模型接口。

Runtime: Torch 2.8.0+cu128, Transformers 4.57.6, RTX 5090, bfloat16, SDPA.
Generation used temperature 0.8, seed 42, top-p 1, top-k disabled, and repetition
penalty 1. Model loading took 32.875 seconds; the root-and-fork check took 4.485
seconds in this run. These are one-run observations, not a performance benchmark.

运行环境：Torch 2.8.0+cu128、Transformers 4.57.6、RTX 5090、bfloat16、SDPA。
采样使用温度 0.8、随机种子 42、top-p 为 1、关闭 top-k、重复惩罚为 1。
本次模型加载耗时 32.875 秒，两次生成及验证共耗时 4.485 秒。
这些数据仅描述本次执行，不是性能基准测试。

Log probabilities come from `log_softmax` of raw model logits, **before** temperature
or other sampling transformations. At most five candidates were inspected per
position; special tokens and candidates that cannot decode to complete UTF-8 text
were excluded. Repeated decoded candidate strings retain the highest individual
observed log probability, without adding probabilities together. The displayed
scores are neither factual confidence nor the final sampling distribution.

对数概率来自原始模型 logits 的 `log_softmax`，位于温度和其他采样变换**之前**。
每个位置最多检查五个候选，排除特殊 token 和无法解码为完整 UTF-8 文本的候选。
若多个候选解码为相同文本，只保留最高的单个已观测概率，不把它们相加。
这些分数既不表示事实置信度，也不是最终采样分布。

Forking submits the edited text prefix for tokenization again; it does not force
token IDs or reuse the original generation's KV cache. The seed is reused, but
exact reproduction also depends on model weights, runtime, device, and kernels.
Both excerpts stop at their token limit, so they are intentionally incomplete.
The model and adapter are not bundled; importing a recording only replays its
saved paths. Generating new live paths requires a configured model endpoint.

分岔会重新提交编辑后的文本前缀进行分词，不会强制指定 token ID，也不会复用原生成的
KV cache。两次生成使用同一随机种子，但精确复现还依赖模型权重、运行时、设备和内核。
两段续文均因达到 token 上限而停止，并非完整故事。仓库不包含模型和临时适配器；
导入记录只能查看已保存的路线，继续生成新路线仍需配置模型接口。
