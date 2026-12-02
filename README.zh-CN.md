# Forklight · 分岔之光

**改变一个故事，需要多少「意外」？**

[在线体验](https://chiqt.github.io/Forklight/) · [English](README.md) · [实现原理](docs/architecture.zh-CN.md) · [MIT 许可证](LICENSE)

Forklight 是一个轻量的语言模型续写实验室。点击一个 token，选择概率更低的候选，花费少量**绕行比特（detour bits）**，让故事走向另一条路径。保留原文、比较分支，再把整个实验导出。

你的小挑战：在八比特的干预预算内，改变一段科幻微小说的氛围。是否完成挑战由你判断；应用不会用一个分数假装衡量创意。

![Forklight 浏览器界面：故事分支、绕行预算和 token 候选](docs/preview.png)

### 立即运行

**[直接打开实验室](https://chiqt.github.io/Forklight/)**，无需安装或注册。公开页面包含可交互的故事演示和真实 Qwen 实验记录。

本地运行需要 Python 3.10+ 和现代浏览器。演示模式无需 `pip install`、API key、模型下载或前端构建。

```sh
python server.py
```

打开 [localhost:8787](http://127.0.0.1:8787)。

1. 选择故事，读一读它的创作任务。
2. 点击高亮的 token，查看候选及其概率。
3. 在剩余预算内选择一个候选。
4. 比较新续写和原文，把实验导出为 JSON。

**内置演示为人工编写。** 文字、token 划分和概率都是说明机制的示例，不是训练模型的实测结果。只有明确标注的实时模式才包含模型服务的返回数据。演示分支来自有限的预设续写，改变 seed 或 temperature 不会改变它们。界面支持中英文，三个内置故事使用英文。

### 查看真实模型实验

点击**真实 Qwen 示例**，可以载入一次 **Qwen3-4B-Instruct-2507** 实测记录，查看真实 token 概率，以及花费 **5.4101 比特**的 ` paper` → ` parchment` 干预。保存的初始输出和新续写各有 48 个 token，temperature 为 0.8，seed 为 42。静态页面即可检查和比较已有路径；继续生成新分支需要配置模型接口。JSON 是实验记录，不是随项目分发的模型。

[实验说明及原始记录](docs/experiments/README.md) 区分了这次采集与另一次已通过的实时浏览器测试。验证使用临时 Transformers 文本补全适配器，**不代表**已经验证 vLLM 或 llama.cpp 服务。记录中的 `live` 来源标记表示数据来自模型，不表示当前已连接模型服务。

### 一个小想法，完整呈现

| 部分 | 带来的体验 |
| --- | --- |
| 绕行预算 | 把一次生成干预变成具体的取舍：你愿意为一个不寻常的选择花多少预算？ |
| 分支历史 | 保留原始输出和每条探索过的续写。 |
| Token 检查 | 展示已选 token 和可用候选，不补造缺失概率。 |
| 实验导出 | 将提示词、生成参数、分支文字和干预成本一起保存。 |
| 两种运行方式 | 静态演示便于分享；本地 Python 服务可连接真实补全模型。 |

设候选概率为 `p`，当前已采样 token 和返回候选中的最大可见概率为 `p_best`：

```text
成本 = max(0, log2(p_best / p))
     = max(0, (best_logprob - candidate_logprob) / ln(2))
```

概率只有最佳候选一半的选择花费一比特；只有八分之一则花费三比特。预算统计一条分支中保留下来的手动绕行，后续自动生成的 token 不消耗预算。参照物是服务*返回*的最佳候选，不一定是完整词表中的最佳 token。

这只是局部概率比值，不是语义距离、事实准确率，也不是整篇故事的概率。详见[计算方法和数据流](docs/architecture.zh-CN.md)。

### 连接真实模型

先运行一个支持**文本补全和 token 对数概率**的模型服务，例如兼容的 [llama.cpp server](https://github.com/ggml-org/llama.cpp/tree/master/tools/server)。Forklight 请求的是 `POST /v1/completions`；只支持聊天接口的服务无法直接使用。

模型名称应填写服务实际接受的标识符。以下示例假设模型服务已经运行在 8080 端口。

**PowerShell**

```powershell
$env:FORKLIGHT_BASE_URL = "http://127.0.0.1:8080/v1"
$env:FORKLIGHT_MODEL = "your-model-id"
# 仅在服务要求鉴权时设置：
# $env:FORKLIGHT_API_KEY = "your-key"
python server.py
```

**macOS / Linux**

```sh
export FORKLIGHT_BASE_URL="http://127.0.0.1:8080/v1"
export FORKLIGHT_MODEL="your-model-id"
# 仅在服务要求鉴权时设置：
# export FORKLIGHT_API_KEY="your-key"
python server.py
```

打开应用并切换到实时模式。密钥保留在服务进程中，浏览器无需接触它。实时模式会向所配置的模型服务发送提示词。导出的实验包含提示词和生成内容，分享前请检查。

| 设置 | 默认值 / 行为 |
| --- | --- |
| `FORKLIGHT_BASE_URL` | `http://127.0.0.1:8080/v1` |
| `FORKLIGHT_MODEL` | 未设置；配置后才启用实时模式 |
| `FORKLIGHT_API_KEY` | 可选的 Bearer 凭证 |
| `python server.py --port 9000` | 修改本地应用端口；默认为 8787 |

本地服务接受 0 到 2 的 temperature，每次请求最多生成 128 个新 token。适配器识别传统 completion logprobs，以及较新兼容服务的 `logprobs.content` 结构。不同服务对概率、种子和 token 边界的支持仍可能不同。

**分支通过重新提交文本实现。** Forklight 把原始提示词、保留的前缀和你选中的 token 文本拼成新提示词。服务重新分词后，token 序列可能发生变化，因此这不是按 token ID 强制解码。复用种子用于记录预期的采样参数，不保证跨服务、模型版本或硬件得到相同输出。

### 在 GitHub Pages 上展示

公开演示的全部文件位于 `web/`，不需要后端、密钥或构建步骤。

1. 将项目推送到你的 GitHub 仓库。
2. 在 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。
3. 在 **Actions → Deploy demo to Pages** 中，针对 `main` 手动运行工作流，或者向 `main` 推送 `web/` 的变更。

工作流只发布 `web/`。`main` 上该目录或 Pages 工作流的变更会自动部署，也支持手动运行。公开演示地址为 **[chiqt.github.io/Forklight](https://chiqt.github.io/Forklight/)**。Pages 提供说明性演示和 Qwen 实测记录；生成新的实时续文请使用本地 Python 应用。仓库设置见 [GitHub 自定义工作流文档](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。

### 阅读代码

```text
web/engine.js       分支状态、概率成本、实验文件校验
web/demo.js         原创且明确标注的示例故事数据
web/app.js          浏览器交互与渲染
web/index.html     页面结构
web/style.css      视觉样式
server.py          静态文件服务与可选的模型补全代理
tests/             数据引擎测试和模拟模型服务测试
docs/              中英文实现说明
```

从 `engine.js` 开始，沿着一次分支操作读到 `app.js`，再看 `server.py`。代码借鉴 Karpathy 教学项目中值得学习的做法：小函数、直观的运算、简单的数据结构，以及解释「为什么」的注释。阅读核心逻辑前无需先学习一层框架。

使用 Node.js 22+ 和 Python 3.10+ 运行检查：

```sh
node --test tests/engine.test.mjs
python -m unittest discover -s tests
```

**38 项自动测试**（14 项 Node.js、24 项 Python）覆盖分支成本计算、实测样例完整性和受控返回数据下的服务适配。另外完成了真实 Qwen 的输出及分支验证；[实时浏览器测试](docs/experiments/browser-verification.json) 生成了包含 64 个 token 的初始输出，检查五个候选、完成干预并保留原文，未出现浏览器运行时错误。这些验证使用实验说明中的临时 Transformers 适配器，其他模型服务尚未实测；重新执行实时生成仍需自行配置模型接口。

### 参考与定位

Token 可视化和分支生成已有优秀实践：[Transformer Explainer](https://github.com/poloclub/transformer-explainer) 通过交互展示 Transformer 内部计算，[Multiverse](https://github.com/gfxroy/multiverse) 通过 logprobs 探索候选续写。Forklight 聚焦更小的创作实验：**按概率计价的干预、有限预算，以及可检查的分支记录**，并保持运行时无第三方依赖。项目不声称首创分支生成。

[nanoGPT](https://github.com/karpathy/nanoGPT) 和 [micrograd](https://github.com/karpathy/micrograd) 启发了直接、易读的代码风格。Forklight 为独立实现，与上述项目无隶属关系。

由 [ChiQt](https://github.com/ChiQt) 制作。代码及内置原创演示数据采用 [MIT 许可证](LICENSE)。
