# AGENTS.md — Vegetation Studio 仓库全局 AI Agent 强制规范

本文件对所有进入本仓库工作的 AI 编程与创作 Agent（Antigravity、Claude Code、Codex、Cursor、Windsurf、DeepSeek 等，无论通过源码修改还是通过 `vegetation-studio` MCP 工具调用）**无条件强制生效**。

---

## 一、第一铁律：生成或导出任何树木与作物必须默认带生长动画

> **核心强制要求**：在本项目中生成、新增、重构、组合或导出**任何树木、灌木、花草、藤蔓、水底植物、粘土植物或农场作物**时，**必须 100% 默认具备并导出生长动画效果**！严禁生成或交付只有死态静态网格、无法播放生长动画的植物资产（除非用户明确要求 `exportGrowthAnimation: false` 或 `stageExportMode: "static-stage"` 静态实例化模型）。

### 1. 两类植物的标准生长动画方案（详见 [`docs/growth-animation-algorithm.md`](./docs/growth-animation-algorithm.md)）
1. **所有树木 / 灌木 / 花草 / 藤蔓 / 水底植物 / 粘土植物 / 3D 画线树 / AI 树 / 场景群落**：
   - 采用 **60fps 零分配 Q 弹连续生长引擎**（`src/tree/growth.ts` + `src/assembly/growth.ts`）：
     - 主干/分枝走拓扑因果推进 `SpineWoodBinding`（未萌发子枝随父枝梢头推进，零悬浮断枝 + 展叶微震回弹）或逐环扫掠 `TubeSweepBinding`（攀爬藤蔓自适应逐环 `BINS` 紧贴宿主零缩弦穿模；粘土主干/分枝平滑破土拔高）；
     - 叶片/针叶/花果/粘土 SDF 云团走 `ComponentPopBinding`（校准 `<1%` 误差弹性过冲、黄金角 `137.5°` 螺旋级联、3D Rodrigues 顶点与法线同步旋转、每帧 `0` 字节堆分配）；
     - 默认生长预设 `'bouncy-build'`（`12` 个 Morph Targets + `Root` 单骨骼蒙皮，GLB / Split glTF / UE5 FBX 7.4 全格式导入即播）。
2. **所有农场阶段作物（`kind === 'crop'`，如番茄、甜椒、草莓、向日葵、甜玉米及一切新增作物）**：
   - 采用 **六阶段植物学自然发育 + 五层 Q 弹 MG 节奏 + 对标《桃花岛》三通道雕刻 PBR 引擎**（`src/tree/crop.ts` + `src/tree/growth.ts`）：
     - **植物学硬规律**：① 下胚轴与基部节间永久锚定（Stage 1→5 顶点漂移 `< 1.5 mm`），拔高仅来自顶端分生组织逐节抽长；② 子叶在真叶展开后自然黄化脱落；③ 叶片采用**单曲面移动 UV 分界 $F_s(u, v)$ 原位由叶尖向叶基枯黄卷曲下垂**（严禁缩回茎干或切换双网格）；④ 默认干净 `y = 0` 根颈接地（`soilMound: false`），攀援/高秆蔬菜在 Stage 2 Q 弹扎入杉木圆桩支架。
     - **五层 Q 弹 MG 曲线**：阶段节拍变速 S 曲线 + 整株体积守恒挤压拉伸（$s_y \cdot s_{xz}^2 = 1$）+ 器官差异化欠阻尼弹簧过冲 + 茎秆向上行波甩尾与叶柄惯性拍动 + 果实果冻各向异性弹跳。
     - **《桃花岛》级三通道 PBR 与解析毛绒法线**：1024×1024 4×4（10% 零光晕扩边）雕刻高度场同步生成 `BaseColor + NormalMap + RoughnessMap`，全程直接计算解析光滑毛绒法线（严禁调用 `computeVertexNormals()` 暴露低模折痕）。
     - **默认导出规范与可采摘果实分离（游戏交互就绪）**：`growthPreset: 'farm-stages'` + `stageExportMode: 'multi-clip'`，单文件默认（`mode: 'merged'`）内嵌 1 个成熟态（Stage 4）`SkeletalMesh`（1 Draw Call）+ **`Root` 主骨骼与每颗果实独立子骨骼 `Bone_Fruit_01 .. Bone_Fruit_0N`（轴心精准锚定于果蒂挂接点）** + `30` 个共享相对形态键 + `6` 段命名动画栈（`01_Sprout`..`06_FullLifecycle`）+ `Root` 浮点曲线（`Stage` / `Ripeness` / `Wither`）；同时原生支持 **`mode: 'separate'` 分体子网格导出**（`Crop_Body` + 独立果蒂轴心子网格 `Fruit_01 .. Fruit_0N`）以及 **`stageExportMode: 'picked-fruit'` 单独采摘果实掉落物导出**（XZ 居中、`minY = 0` 原点接地的成熟单果+宿存果萼静态资产）。

### 2. MCP 与代码调用规范
- **通过 MCP 生成与导出时**：
  - 加载或修改完植物后，调用 `tree_growth_control({ action: "probe" })` 或 `scene_growth_control({ action: "probe" })`（农场作物加 `probeStages: true`）校验 `nanCount === 0` 且 `restMaxResidual === 0`。
  - 调用 `tree_export_glb`、`scene_export_glb`、`clay_export_glb` 时保持默认 `exportGrowthAnimation: true`（作物会自动导出 `multi-clip` 6 段动画栈，树木/粘土/场景会自动导出连续 Q 弹生长动画）。
- **通过 TypeScript 代码生成与导出时**：
  - 新增任何预设或物种必须确保 `createPlantGrowthRig(asset.group)` 产生有效动态生长绑定，并通过 `tests/growth.test.ts` 的**全量预设生长动画契约测试**。
  - 脚本导出植物请使用 `exportAnimatedPlantGlb(group, options)`（或显式传入 `exportGrowthAnimation: true`）。

---

## 二、第二铁律：植物自然构造规律与风格化游戏空间美学门禁（严禁摊饼重叠与遮果）

> **核心强制要求**：新增或修改任何农场作物（`kind === 'crop'`）或低矮灌草植物时，**必须接入底层植物空间与美学架构引擎 [`src/tree/crop-architecture.ts`](./src/tree/crop-architecture.ts)**（详见 [`docs/growth-animation-algorithm.md`](./docs/growth-animation-algorithm.md) 第五节），严禁手写无空间分层的扁平放射叶环！

1. **必须归属七大植物学体制（`CROP_BAUPLANS`）并遵守风格化叶片预算**：
   - 通过 `bauplanForSpecies` 与 `resolveStylizedLeafBudget` 控制商业级可读剪影（如莲座/瓜类 `4–6` 主叶、木桩茄果/单子叶 `5–8` 主叶），严禁堆砌 20–30 片共面大叶造成“绿饼”死叠；单子叶（玉米等）严格遵守**一节一叶**螺旋二列互生。
2. **三层抛物线立体分层 + 实体插接零悬浮 + 英雄挂果视窗**：
   - 莲座与丛生叶采用 `planRosetteLeafMosaic` + `buildParaboloidPetioleSegments`（外层低展先发 → 中层拱起次发 → 后冠高耸晚发，相邻扇区强制错层），面向 3/4 镜头（`heroCameraAzimuth`）预留无遮挡挂果/开花展示视窗；
   - 三出/羽状复叶必须使用 `solveCompoundLeafletFan` + 网格内置窄基小叶柄（`radialOffset <= 2 mm` 实体衔接叶柄顶端，**严禁小叶悬空断离**）；圆瓣五瓣/四瓣花采用 **12 顶点圆弧花瓣 + 手性风车边缘叠压**（严禁单顶点菱形折纸尖瓣）；包菜等结球作物的抱球领叶必须位于球心外径之外（零穿球切割）。
3. **构建期 3D 防穿插松弛、冠心 3D AO 与 `auditCropSpatialQuality` 硬门禁**：
   - `buildCropPlant` 统一执行 `relaxCropSpatialLayout`（跨阶段 3D 有向叶带 SAT 防碰撞与拨叶露果）与 `applyCropSpatialColorHierarchy`（深翠冠心 3D AO + 内嫩外深叶龄色彩层级）；
   - 新增任何 `crop-*` 预设必须 100% 通过 `tests/growth.test.ts` 中的 `auditCropSpatialQuality` 断言（`severeCollisionPairs === 0`、`topPorosity >= 0.22..0.32`、`leafVerticalStratificationM >= 0.035`、`heroFruitVisibility >= 0.70`）。

---

## 三、全局制作门禁与受保护数据边界

1. **状态交接页**：开始复杂开发前先读 [`PROJECT_STATE.md`](./PROJECT_STATE.md) 与 [`docs/growth-animation-algorithm.md`](./docs/growth-animation-algorithm.md)。
2. **受保护用户数据（严禁覆盖或清空）**：
   - `user-presets/`、`user-textures/`、`release/win-unpacked/data/`。桌面端打包前必须先完整备份并在打包后原样恢复并校验。
3. **修改源码必跑门禁**（Windows PowerShell 严禁用 `&&`，请用 `; if ($LASTEXITCODE -eq 0)`）：
   ```powershell
   npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }; if ($LASTEXITCODE -eq 0) { npm run build }
   ```
4. **视觉审图门禁**：任何新植物/作物/岩石几何或贴图改动，必须在多视角（正 / 侧 / 顶 / 45° 英雄角）下渲染并亲自审图确认美感、轮廓、法线与生长各阶段形态自然达标后方可交付。
