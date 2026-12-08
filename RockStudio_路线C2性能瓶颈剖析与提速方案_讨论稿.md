# Rock Studio（路线 C2）性能瓶颈剖析与提速方案 — GPT 架构讨论稿

> **文档目的**：用于与 GPT / 图形架构师深度讨论并敲定 Rock Studio（尤其是路线 C2 显式布尔 + 512 PBR 烘焙管线）及场景组装台（`scene.html`）的性能重构方案。
> **问题现象（用户实机反馈）**：「石头功能非常卡，等待超过 30s 才显示，改动参数更是卡到离谱。」
> **性能基线红线（引自 `RockStudio_石头算法与贴图重构_架构讨论稿.md` §1.2）**：
> - 交互拖拽响应 `< 100 ms`
> - 松手 / 触发 512 PBR 烘焙 `< 1.5 s`（后台 Worker 异步，绝不阻塞主线程）

---

## 一、实测性能画像（无头 Chrome 实测，Dev & Prod Preview 一致）

在同一台开发机上使用 Chrome（分别实测 Vite Dev 与 `vite preview` 生产产物）对全部石头管线进行端到端 profiling，结果如下（普通办公本 / 轻薄本单核更慢，实测时间通常再乘 `1.3x ~ 2.0x`）：

| 管线 / 预设 | 网格规模 | 布尔 / 几何 | UV 展开 | 光栅化 | **CPU 光追 AO (`bvhAoMs`)** | **材质+硬边距离 (`materialMs`)** | 膨胀 | **单次出图总耗时** |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **C2 · 苔藓层叠巨岩 (`terraced-moss-bluff-c2`)** | 13 块互锁 / 884 面 / 71 图表 | 21 ms | 22 ms | 202 ms | **18,394 ~ 20,629 ms** | **3,800 ~ 4,639 ms** | 31 ms | **22.5 ~ 25.1 秒** |
| C2 · 低矮横展砂岩 (`sandstone-ledge-c2`) | 230 面 / 23 图表 | 20 ms | 22 ms | 149 ms | **4,026 ~ 4,365 ms** | **1,178 ~ 1,239 ms** | 64 ms | **5.4 ~ 6.8 秒** |
| C2 · 阶梯方巨岩 (`block-bluff-c2`) | 220 面 / 21 图表 | 13 ms | 8 ms | 155 ms | **3,646 ~ 4,365 ms** | **1,158 ~ 1,206 ms** | 72 ms | **5.1 ~ 6.0 秒** |
| 路线 B · SDF 实验 (`sandstone-ledge-b`) | N=30 Surface Nets | — | — | 748 ms | 62 ms | 64 ms | 71 ms | **1.0 ~ 1.6 秒** |
| 传统 12 套石头预设（默认细分） | 900 ~ 4,064 面 | 7 ~ 33 ms | — | — | — | — | — | **7 ~ 33 ms** |
| 传统石头最极限（5 石×3 叠层×2 细分×6 碎石） | 128,214 顶点 | 114 ms | — | — | — | — | — | **114 ms** |

**核心结论**：
- **99% 的耗时完全集中在 `src/rock-v2/poly-pbr.ts` 的 `bakePolyCsgPbr()` 中的 Pass 2（AO）与 Pass 3（硬边距离）**。
- Manifold WASM 布尔建模本身极快（`13~21 ms`），灰模拖拽预览仅 `17~60 ms`，问题完全不在 CSG 建模本身。

---

## 二、代码级根因剖析与算力账本

### 根因 1：Pass 2「伪 BVH」纯 JS 暴力射线追踪 AO（占总耗时 ~82%）

- **位置**：`src/rock-v2/poly-pbr.ts` L972–1117
- **现状**：耗时字段虽名为 `bvhAoMs`，但**并未构建 BVH 或任何空间划分结构**。代码只是预处理了一个按三角形 AABB（扩展 `maxAoDist = 0.45m`）和半空间粗筛的扁平数组 `occludersOfTri[t]`，然后对每个有效纹素 × 每条半球射线线性遍历整个 `occludersOfTri[t]` 做 Möller-Trumbore 求交。
- **实测内层算力账本**：

| 预设 | 三角面数 | 有效像素数 (`512² × coverage`) | 每像素射线数 | 平均候选遮挡面 / 最高 | **单次烘焙射线-三角形求交次数** | 实测耗时 |
|---|---:|---:|---:|---:|---:|---:|
| `sandstone-ledge-c2` | 230 | 125,305 | 16 | 15.2 / 85 | **~3,050 万次** | 4.0 ~ 4.4 s |
| `block-bluff-c2` | 220 | 127,140 | 16 | 14.5 / 71 | **~2,950 万次** | 3.6 ~ 4.4 s |
| `terraced-moss-bluff-c2` | 884 | 141,558 | 10 | **96.8 / 278** | **~1.37 亿次** | **18.4 ~ 20.6 s** |

- 备注：AO 在烘焙结束后紧接着就会做一次 Chart 隔离的 `3×3` 平滑滤波（L1120–1142），说明 AO 本身是典型低频软遮蔽信号，在 `512×512` 全分辨率逐像素做无加速暴力光追属于严重过度计算。

---

### 根因 2：Pass 3 逐像素暴力全量扫描硬边距离，且重复计算 2~3 遍（占总耗时 ~17%）

- **位置**：`src/rock-v2/poly-pbr.ts` L1240–1257
- **现状**：对每一个有效纹素，代码无空间索引地全量遍历 3 个硬边数组求 3D 点到线段距离：
  ```ts
  for (let i = 0; i < convexEdges.length; i++)  pointToSegDistSq(px, py, pz, convexEdges[i])   // 294 条
  for (let i = 0; i < hardEdgesAll.length; i++) pointToSegDistSq(px, py, pz, hardEdgesAll[i])  // 562 条
  for (let i = 0; i < notchEdges.length; i++)   pointToSegDistSq(px, py, pz, notchEdges[i])    //  72 条
  ```
- **问题**：
  1. `terraced-moss-bluff-c2` 每个像素要算 **928 条边**，`141,558 × 928 ≈ 1.31 亿次` `pointToSegDistSq`（耗 **3.8 ~ 4.6 秒**；简单预设也需 ~3,500 万次 / **1.2 秒**）。
  2. `convexEdges` 与 `notchEdges` 本身几乎完全是 `hardEdgesAll` 的子集，同一条线段被重复算了 2~3 遍。
  3. **关键数学性质**：着色逻辑中所有距离遮罩都有极小的最大截断半径 `R_max`：
     - `distConvex` 最大有效范围 `<= 0.105 m`（苔藓边缘内缩 `smoothstep(0.014, 0.105, insetDist)`，棱边高光 `<= 0.030 m`）
     - `distHard` 最大有效范围 `<= 0.065 m`
     - `distNotch` 最大有效范围 `<= 0.110 m`
     - 也就是说，距离超过 `~0.14 m` 的边在数学上**绝对不影响任何像素结果**，却仍被每个像素全量遍历。

---

### 根因 3：调度与缓存架构缺陷——将 22s 放大到 30~50s+，且“改动卡到离谱”

1. **单 Worker 同步死锁、无法中断（`poly-c-client.ts` L183–192 & `poly-c.worker.ts` L93–183）**
   - 切换进路线 C2 或切换预设时，灰模预览仅 20~60ms 完成，但随即自动派发一次 `bake`（`polyCAutoBakeAfterPreview = true`）。
   - `bakePolyCsgPbr()` 在单个 Worker 线程内是**完全同步的 22~25 秒死循环**，运行期间**无法抢占、无法取消**。
   - **典型 30~50 秒卡顿路径**：
     - 路径 A：点「路线 C2」（自动开烘 `sandstone-ledge-c2` 耗 5.8s）→ 紧接着点「苔藓层叠巨岩」（排队在 5.8s 后再烘 25.1s）→ **实等 30.9 秒**。
     - 路径 B：烘焙中途拖动任何滑杆 → 新提交的 17ms 灰模预览被 `inFlightJobId !== null` 死锁在旧的 25s 烘焙后完全不动；松手后再排队开启新一轮 25s 烘焙 → **随便调一下参数就等 30~50 秒**。

2. **几何参数与外观参数未解耦，零缓存**
   - `poly-c.worker.ts` L106–154 每次收到 `bake` 请求，都无条件重跑完整链条：`buildRouteCRock` → `unwrapPolyCsgUvCharts` → **20s 光追 AO** → **4s 硬边距离** → 材质合成。
   - 哪怕用户只是改了 **`石体基色`**、**`浅层理强度`**、切换 **`PhotoCraft / 旧程序浅细节 / 材质基线`**、或导入替换自定义 PhotoCraft 贴图（3D 几何体分毫未变），依然要白等 **22~25 秒**！

3. **场景组装工作台（`scene.html`）甚至直接在 UI 主线程同步烘焙**
   - 位置：`src/assembly/builder.ts` L229–257、`src/assembly/main.ts` L2246–2293。
   - 加载包含 `rock-c2` 的场景（如内置/保存场景 `风格化16种植物与苔藓层叠巨岩资产集`）、在场景中新增放置「17 苔藓层叠方巨岩」、或在属性栏修改其任意参数时，都是**直接在浏览器主线程同步调用 `bakePolyCsgPbr()`**（既未走 Worker 也无缓存），导致整个页面直接冻结无响应 20~30+ 秒。

---

### 根因 4：次要交互与打包问题

1. **传统 12 个石头预设滑杆无 `requestAnimationFrame` 合帧节流**（`src/rock/main.ts` L1700–1729）：连续拖动时每次 `input` 事件都同步执行 `buildRockGroup()` + `viewer.refreshShadows()`（1024×1024 阴影重绘），在「精雕细凿（细分=2）」或高面数石堆下明显掉帧。
2. **模块依赖过重**：`src/rock/main.ts` L22 直接引入 `../assembly/spec`，间接把树木/植物/AI 场景模块全部拉进 `rock.html`（开发模式首次多加载 100+ 模块，增加 ~1s 冷启开销）；且主线程 fallback 与 `?worker&inline` 各自打包了 `manifold.wasm` base64 副本。

---

## 三、候选提速方案设计（请 GPT 共同评审与取舍）

整体思路：**先从算法复杂度砍掉 95%+ 无效计算，再用三阶段缓存 + 可中止并发彻底解决交互卡顿**。

### 维度 A：Pass 2 光追 AO 加速（目标：从 20,000 ms 降至 `< 250 ms`）

| 方案 | 实现方式 | 预估耗时 (`terraced-moss-bluff-c2`) | 画质/精度影响 | 工程复杂度与风险 |
|---|---|---:|---|---|
| **A1：扁平数组 BVH（SAH / 中位数划分）** | 用纯 TypedArray 实现无 GC 递归/栈式 BVH + AABB slab 求交 + 早期距离裁剪（按 `bestT` 剪枝），仍做全分辨率 512 光追 | ~1,800 ~ 3,000 ms（约 7~10× 提速） | **0 误差**（数学等价） | 低；纯 TS、Worker 友好、无外部依赖 |
| **A2：扁平 BVH + 半分辨率 `256×256` 光追 AO + Chart 隔离双边上采样（推荐候选）** | AO 在 `256×256` 网格上（或在 512 贴图上以 2×2 步长采样，遇到高曲率/V 槽像素自适应加密）用 BVH 光追，再按 `chartId + faceId + 法线` 权重双边上采样至 512 | **~200 ~ 450 ms**（约 **50~100×** 提速） | 极微（AO 本身低频且原管线就做 3×3 模糊；V 槽像素自适应加密可保持接缝锐度） | 中低；纯 TS、确定性可单测、Worker 零兼容风险 |
| **A3：WebGL2 FBO 离屏多方向阴影图（Shadow-Map Hemisphere AO）** | 用 WebGL2 渲染 16~24 个半球方向正交深度图，再用 UV 光栅化 shader 采样投影遮蔽 | **< 40 ms** | 轻微深度 bias/偏移差异；无头环境需依赖 WebGL2 | 高；不能跑在标准 Web Worker（或需 `OffscreenCanvas` WebGL2 兼容性处理，Safari/Electron/Vitest 需维护双路径） |
| **A4：将 AO + 边距离编译为小型独立 WASM（Rust/C++）或复用计算核** | 保持原逻辑迁移到 WASM + SIMD | ~300 ~ 800 ms | 0 误差 | 中高；引入额外构建链与体积 |

> **向 GPT 提问 1**：对于 220~1,500 面的低多边形显式 CSG 岩石，**A2（扁平 BVH + 256/自适应稀疏采样 + Chart 隔离双边上采样）** 与 **A3（WebGL2 GPU 烘焙）** 相比，在兼顾 `Web + Electron + Safari + Vitest 确定性回归测试` 前提下，你更推荐哪一条？如果走 A2，对窄倒角/V 槽（`isShoulderNotchFace` / `isLocalBevelFace`）做「满采样 + 大平面 2×2 采样双边插值」是否会带来接缝伪影？如何设计最稳妥的采样与 BVH 遍历结构？

---

### 维度 B：Pass 3 硬边距离加速（目标：从 4,000 ms 降至 `< 80 ms`，且零误差）

- **方案 B1（推荐）：单表合并 + 3D 均匀体素网格（Uniform Spatial Hash Grid）**
  - 将 `hardEdgesAll` 统一为一张去重后的扁平 `Float32Array`（附带位掩码 `flags: IS_CONVEX | IS_HARD | IS_NOTCH`），单次循环同时更新 `minConvexD2 / minHardD2 / minNotchD2`，消灭 2~3 倍重复遍历。
  - 利用所有遮罩的最大截断半径 `R_max = 0.14 m`，在岩石 AABB 上建 `16×16×16`（或单元边长 `~0.14m`）的扁平 CSR 网格，每条边只登记到其 AABB 膨胀 `R_max` 所覆盖的格子里。
  - 每个有效纹素只查自己所在单格内的候选边（平均从 928 条骤降到 **~5~15 条**，若格子为空直接返回 `R_max`）。
  - **数学上 100% 精确无损**，预计从 `3,800~4,600 ms` 降到 **`40~80 ms`**（50~100× 提速）。

- **方案 B2（配合缓存）：距离场与几何阶段绑定缓存**
  - 将 `distConvex / distHard / distNotch` 存成 3 个 `Float32Array(512*512)`（合计 3 MB）随几何缓存复用，外观参数变化时耗时直接归零。

> **向 GPT 提问 2**：方案 B1 的 3D 均匀网格（单格查边，边按膨胀 `R_max` 登记）在 `terraced-moss-bluff-c2`（外包盒约 `1.4×1.1×1.3 m`，`R_max = 0.14 m`）上，网格步长取 `R_max`（单格查询）还是取 `R_max/2`（3×3×3 邻域查询）内存与命中效率更优？有没有必要进一步按三角形面片预过滤边？

---

### 维度 C：三阶段缓存 + 可中止并发调度 + `scene.html` 去主线程化

1. **三阶段烘焙缓存（Geometry → Spatial Bake Cache → Appearance Synthesis）**：
   - **Stage 1（几何 + UV + 光栅化）**：Key = `(preset, seed, shoulderDepth, bevelScale, notchDepth)`。
   - **Stage 2（AO + 3D 硬边距离场）**：Key 同 Stage 1，缓存 `aoSmooth`、`distConvex`、`distHard`、`distNotch`。
   - **Stage 3（PBR 材质合成 + 膨胀）**：Key = `(mode, baseColorHex, strataStrength, pbrAssetVersion)`。
   - **收益**：用户调节 **`石体基色`**、**`浅层理强度`**、切换 **`PhotoCraft / 旧程序浅细节 / 材质基线`**、或导入新贴图时，完全跳过 CSG + UV + 光栅化 + AO + 边距离，**`< 150 ms` 瞬间更新**！

2. **解决单 Worker 死锁（两种候选架构对比）**：
   - **选项 C1（双 Worker 分离 + 可强制终止 Bake Worker）**：
     - `PreviewWorker` 常驻专跑 `preview`（Manifold WASM 只需加载一次，拖拽稳定 15~30ms，永远不被任何烘焙阻塞）。
     - `BakeWorker` 专跑 512 PBR 烘焙；若旧烘焙未完且新参数到来，支持直接 `terminate()` 立即杀掉（或配合下述分片检查软取消，避免频繁重建 WASM）。
   - **选项 C2（双 Worker + Bake Worker 内按行分片软取消 / MessageChannel 让步）**：
     - `PreviewWorker` 永不被阻塞；`BakeWorker` 每处理 16~32 行光追/材质通过 `setTimeout(0)`（或 `SharedArrayBuffer` 若可用）检查是否有更新的 `jobId`，若已过期立刻 `return`，既不销毁 WASM 实例与 Stage 1/2 缓存，又能在 `< 15 ms` 内放弃过期烘焙！
   - **交互优化**：点击切预设或松手时增加短防抖（例如 `120~180ms`）再触发 `bake`，避免快速连点切换 3 个预设时把前两个无效烘焙都算一遍。

3. **场景组装工作台（`scene.html`）去主线程阻塞**：
   - 将 `src/assembly/builder.ts` 中 `item.kind === 'rock-c2'` 改为调用共享的后台 `PolyCWorkerClient` + LRU 纹理/几何缓存（按完整 `PolyCRockSpec` 做 Key）。
   - 加载场景或拖拽参数时采用 **渐进式挂载**：20ms 内先挂载灰模/旧贴图让场景立即可见、可旋转，后台 Worker 烘完后原地替换 `material` 贴图，彻底消灭 20~30s 主线程假死。

> **向 GPT 提问 3**：在选项 C1（`terminate()` 硬杀 Bake Worker）和选项 C2（`PreviewWorker` 独立 + `BakeWorker` 分片软取消以保留 WASM 与 Stage1/2 缓存）之间，哪种工程上更稳？特别注意：在浏览器无 COOP/COEP 头时没有 `SharedArrayBuffer`，如果用 `setTimeout(0)` 切分扫描行，如何避免 `onmessage` 事件排队延迟或状态竞态？

---

### 维度 D：外围轻量化与体验细节

1. **传统 12 预设滑杆防抖**：`src/rock/main.ts` 的 `input` 事件改为 `requestAnimationFrame` 合帧执行 `rebuild(false)`，拖拽中阴影贴图刷新节流到 `250~300ms` 一次、松手时补一次清晰阴影。
2. **拆解 `rock.html` 的无关依赖**：将 `PolyCRockSpec` 及默认定义从 `src/assembly/spec.ts` 抽离为独立的轻量模块 `src/rock-v2/poly-spec.ts`，避免 `rock.html` 顺带把整套树木/花卉/AI 场景代码打进包里。
3. **排查 `manifold.wasm` 重复内联**：评估主线程 fallback 是否真的需要静态打包一份 `manifold-wasm-b64`（若改为动态 `import()` 仅在 Worker 构造失败时才加载，可大幅瘦身主 bundle）。

---

## 四、请 GPT 重点拍板的 6 个问题清单

1. **AO 方案定型**：`扁平 BVH + 256/自适应稀疏采样 + Chart 隔离双边上采样` 是否是当前纯前端 + 跨端（Web/Electron/Safari/Vitest）约束下的最优解？有没有更适合 200~1,000 面硬表面岩块的 AO 近似/加速技巧（例如针对同一平面三角形批量构建共享 BVH 或利用面法线做背面剔除）？
2. **AO 与法线/苔藓质量守恒**：如果 AO 降半分辨率后双边上采样，如何确保 `terraced-moss-bluff-c2` 的关键质量指标（`shoulderNotchMeanAo`、凹缝折痕对比度、苔藓边缘接触阴影、零跨 Chart 渗色）不退化？
3. **3D 均匀网格 vs 按 Chart 预筛边**：Pass 3 硬边距离用「合并单表 + 3D 均匀网格」是否还有进一步压榨空间？
4. **PhotoCraft 三平面采样微优化**：在 `src/rock-v2/photocraft-sampler.ts` 中，`sampleBilinear` 每次调用都返回新数组 `[r, g, b]`（每像素最多 12 次堆分配 × 141k 像素 ≈ 170 万次短命数组分配），改为无分配内联/复用缓冲是否能把材质合成本身再砍掉一半？
5. **Worker 并发架构**：双 Worker（Preview 独立 + Bake 分片可取消）+ 三阶段缓存（Geometry / AO+EdgeDist / Material）是否有隐藏的边界问题（如用户导入自定义 PhotoCraft 贴图、快速连续改参数、GLB 导出等待最新烘焙完成）？
6. **渐进出图策略**：是否建议把「首次烘焙」进一步做成 **两档渐进**：`128/256 快速预览 PBR（< 150ms）` → 空闲后静默升级到 `512 成品 PBR（< 600ms）`？还是只要 512 烘焙本身压到 `< 600ms` 就没必要做两档闪烁？

---

## 五、重构后验收目标（性能 + 质量双门禁）

| 指标 | 当前实测 | 重构目标 |
|---|---:|---:|
| `terraced-moss-bluff-c2` 首次全量 512 PBR 烘焙 | 22,500 ~ 25,100 ms | **< 800 ms**（提速 > 28×） |
| `sandstone-ledge-c2` / `block-bluff-c2` 全量 512 PBR 烘焙 | 5,100 ~ 6,800 ms | **< 350 ms**（提速 > 15×） |
| 仅改颜色 / 浅层理 / 切 PhotoCraft 材质模式 | 22,500 ~ 25,100 ms | **< 150 ms**（命中缓存，提速 > 150×） |
| 烘焙中途拖动几何滑杆 → 灰模上屏延迟 | 被堵死 20 ~ 30+ s | **< 40 ms**（Preview Worker 零阻塞） |
| `scene.html` 加载/放置/编辑 C2 石头主线程阻塞 | 22 ~ 30+ s 页面假死 | **< 30 ms**（后台 Worker + 渐进贴图替换） |
| 视觉与单测一致性 | `vitest` 现有测试全过 | 现有测试全过；AO/Albedo 与原暴力结果误差在肉眼不可分辨范围，零跨缝渗色 |
