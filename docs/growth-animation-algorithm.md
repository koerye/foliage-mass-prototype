# Vegetation Studio 植物与农场作物生长动画算法及工程规范

> **适用范围**：本规范为 `foliage-mass-prototype`（Vegetation Studio）的核心强制工程标准。**任何人类开发者或 AI Agent** 在本项目中新增、修改、组合或导出任何树木、灌木、花草、藤蔓、水底植物、粘土植物或农场作物时，**必须 100% 接入并默认携带本规范定义的生长动画效果**，严禁交付无生长动画的静态死态植物（除非用户显式传入 `exportGrowthAnimation: false` 或 `stageExportMode: 'static-stage'` 要求导出纯静态实例化网格）。

---

## 1. 双路线自动路由总览（`defaultGrowthSpecForAsset`）

所有程序化植被与粘土植被由 `src/tree/growth.ts` 中的 `createPlantGrowthRig(root, options)` 与 `defaultGrowthSpecForAsset(rootOrSpec)` 统一纳管，并按拓扑自动路由至两套专用引擎：

| 资产类别 | 涵盖范围（`TreeKind` / 工作台） | 默认动画预设 | 默认导出模式 | 形态键与动画轨结构 |
|---|---|---|---|---|
| **路线 A：树木 / 自然植被 / 粘土植物连续生长** | `broadleaf`、`conifer`、`palm`、`bamboo`、`lotus`、`grass`、`fern`、`flowerbed`、`botanical`、`underwater`、`vine` + **3D 画线造树（`sketch.html`）** + **AI 多部件树（`ai.html`）** + **粘土植物（`clay.html`）** + **场景群落（`scene.html`）** | `'bouncy-build'`（Q 弹建造；可选 `'magic-pop'` / `'botanical-unfold'` / `'spring-bloom'`） | `continuous`（`exportGrowthAnimation: true`） | `1` 个 `Root` 骨骼 + `12` 个共享相对形态键（`growth_00`..`growth_11`）+ `1` 段 `PlantGrowth`（或 `ScenePlantGrowth`）动画 |
| **路线 B：农场作物六阶段自然发育 + Q 弹 MG 多动画栈** | `kind === 'crop'`（`crop-tomato`、`crop-chili`、`crop-strawberry`、`crop-sunflower`、`crop-corn` 及未来所有新增作物） | `'farm-stages'`（农场阶段 `0→5`） | `multi-clip`（单文件全阶段多动画栈；可选 `transition` / `stage-pack-zip` / `static-stage`） | `1` 个成熟态（Stage 4）`SkeletalMesh` + `Root` 骨骼 + **`30` 个共享相对形态键**（每阶段 `6` 帧采样）+ **`6` 段独立命名动画栈**（`01_Sprout`、`02_Seedling`、`03_Flowering`、`04_Fruiting`、`05_Withered`、`06_FullLifecycle`）+ `Root` 3 条浮点状态曲线（`Stage` / `Ripeness` / `Wither`） |

---

## 2. 路线 A：全品类树木 / 藤蔓 / 水底 / 粘土植物 60fps 零分配弹性生长引擎

核心源码：[src/tree/growth.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/tree/growth.ts)、[src/assembly/growth.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/assembly/growth.ts)

### 2.1 两趟拓扑因果绑定（Two-Pass Causal Binding）
`PlantGrowthRig` 在构造期对任意 `Object3D` 子树做两趟编译，保证**子级器官绝不悬空早于父级枝干出现**：
1. **Pass 1（骨架与主茎先行）**：优先编译所有携带 `geometry.userData.woodGrowthSpans` 的树干/分枝、藤蔓主茎（`kind === 'vine' && role === 'wood'`）、水底植物主体（海带/珊瑚/海绵）、竹竿/荷茎/草本茎以及 **Clay Studio 粘土主干与分枝**（`*_Trunk` / `*_Wood` / `*_Bark` / `*_Branch` / `*_Stem` / `*_Stalk`），并将每个截面环或轴线节点的**实际生长到达时刻 $t_{\text{arrive}} \in [0, 1]$** 写入空间锚点集 `ArrivalAnchor[]`，构建加速查询场 `ArrivalField`。
2. **Pass 2（细枝、叶簇、云团与花果级联迸发）**：编译细枝（`twigGrowthSpans`）、Alpha 叶卡、针叶簇、棕榈羽叶、粘土 SDF 树冠云团/松裙层（`*_Canopy` / `*_Crown` / `*_Leaves`）以及花朵/浆果/挂饰（`*_Flower*` / `*_Blossom*` / `*_Berry*`）。每个连通构件自动向 `ArrivalField` 查询最近父枝锚点的到达时刻作为自身萌发起点。

### 2.2 三大几何绑定算子与严格因果到达不变量
1. **`SpineWoodBinding`（任意深度拓扑主干/竹竿/分枝/细枝因果推进）**：
   - 树干与多级分枝（`src/tree/wood.ts`）、多竿竹丛+分节侧枝+二级小枝（`src/tree/bamboo.ts` `woodGrowthSpans` + `woodBranches`）以及阔叶细枝（`src/tree/assemble.ts` `twigGrowthSpans.parentBranchId`）均显式携带父子挂接拓扑 `(parentId, socket)`。
   - **解析精确到达反解（`tipArrivalRawU`）与硬性因果门控**：父枝梢头推进曲线 $\text{tipU}(u_{\text{raw}}) = 1 - (1 - u_{\text{raw}})^{2.5}$ 的精确反解 $u_{\text{arrive}}(s) = 1 - (1 - s)^{0.4}$ 决定子枝最早萌发时刻，且运行时强制执行 `parentTipU < parentSocket` 硬门控（未到达前子枝 `uRaw = 0`，全部顶点收纳于父枝推进梢头内部并继承父枝弯曲/回弹位移 `baseDy`），**从数学上杜绝“主干/竹竿尚未长到节位，侧枝或细枝已在半空提前冒出”**。
   - 当枝梢叶片集中迸发时，叠加次级微震回弹 `itemRecoil`，赋予树枝真实的动量反馈。
2. **`TubeSweepBinding`（多连通分量自动父子拓扑重建 + 自适应逐环扫掠）**：
   - 自动识别同网格（或跨父网格）中接地主干/主蔓/珊瑚主干（`isRootComp`）与高处悬空的侧枝/藤蔓卷须/灌木分叉/珊瑚多级分枝（`!isRootComp`）：自动定位侧枝在父茎上的最近挂接领口 `collarPos` 与 `parentSocket`，按领口到枝梢真实 3D 距离参数化侧枝，并在父茎梢头到达 `parentSocket` 前将侧枝完全收纳于父梢头内部。
   - 针对螺旋缠绕宿主的攀爬藤蔓（`vine`），采用**自适应逐环 `BINS` 局部截面中心与切向归拢**，确保主蔓与卷须紧贴宿主表面逐段攀爬，彻底消除缩弦穿模与高处卷须悬空早发。
   - 针对水底底座（`holdfast` / `base`）与粘土微缩底座（`DioramaBase` / `Pedestal` / `Plinth`），标记 `isBase = true` 保持稳固接地。
3. **`ComponentPopBinding`（`sampleSocketArrival` 实时因果门控 + Q 弹展叶与法线同步旋转）**：
   - **零分配实时父点到达校验（`sampleSocketArrival`）**：每簇叶片/竹叶扇/针叶/藤叶/荷叶/花朵/粘土云团在每帧直接向父级 `SpineWoodBinding` 或 `TubeSweepBinding` 查询挂接点真实到达进度与布尔状态 `arrived`（兼容 `useFullTimeline` 藤蔓/珊瑚与任意 `woodRatio`），在 `!arrived` 时严格保持 `0` 面积收纳随梢头上升（$C^0$ 连续无缝衔接），到达后方才触发弹性展叶。
   - **校准弹性曲线 + 黄金角螺旋级联 + 3D Rodrigues 顶点/法线同步旋转**：最大缩放严格校准为 `1 + overshoot`（误差 `< 1%`，$t = 1$ 处 `restMaxResidual === 0`）；展开时同步旋转顶点与 `normal`，全流程构造期预分配 `Float32Array`，**每帧 0 字节堆分配**。

### 2.3 场景群落错峰引擎（`SceneGrowthRig`）
- 支持 4 种群落错峰模式：`radial-wave`（中心波纹）、`eco-layers`（生态分层：地被草蕨 → 灌木花丛 → 乔木主景）、`random-pop`（随机错峰）、`sync`（全体同步），并联动 `InstancedMesh` 刷草动画（实例缩放求值外提至顶点循环外，烘焙提速 `16×–48×`）。
- 软化高 `staggerSpread` 下晚发植株的时间压缩，保证最晚萌发植株仍保留 `>= 46%` 完整弹跳时长。

---

## 3. 路线 B：农场六阶段作物自然发育 + 五层 Q 弹 MG +《桃花岛》级三通道 PBR 引擎

核心源码：[src/tree/crop.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/tree/crop.ts)、[src/tree/growth.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/tree/growth.ts)、[src/tree/spec.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/tree/spec.ts)

### 3.1 六个标准农学阶段定义（`FARM_STAGES`）
- **Stage 0 `seed`（种子 / 破土前）**：地表蓄力微芽（无冗余大土包，默认干净 `y = 0` 根颈接地，`soilMound: false`）。
- **Stage 1 `sprout`（发芽 `01_Sprout`）**：下胚轴破土而出，2 片圆润胚胎子叶（Cotyledons）水平舒展。
- **Stage 2 `seedling`（成苗 `02_Seedling`）**：顶端分生组织向上抽节，首轮真叶（羽状复叶 / 闭合三出复叶 / 具柄心形叶）展开；藤本/高秆蔬菜（如番茄、甜椒）在此阶段 Q 弹扎入**田园杉木圆桩支架（`CropStakeDef`）**。
- **Stage 3 `flowering`（开花 `03_Flowering`）**：下部子叶自然老化脱落（Abscission），中上部叶冠丰满，花序梗弹出立体花朵（如折脊五角星金黄番茄花、下垂白铃甜椒花、五瓣金心草莓花、斐波那契浮雕向日葵花盘、玉米雄穗）。
- **Stage 4 `fruiting`（结果 `04_Fruiting` — 绑定基准姿势 Base Rest Pose）**：花瓣凋落坐果，饱满果实（方肩四棱甜椒、五裂绿萼红番茄、3D 凹窝凸籽草莓、饱满甜玉米棒）垂挂压弯果梗。**注意：导出模型的静态 Base Mesh 固定为 Stage 4 成熟结果态**，以便在引擎资产浏览器中直接呈现最美观的成熟缩略图。
- **Stage 5 `withered`（枯萎 `05_Withered`）**：遵循向顶衰老（Acropetal Senescence），叶片由外缘叶尖向叶柄基部原位失水枯黄、卷边下垂，茎秆顶端呈牧羊杖钩状微弯，果实失水皱缩，木桩保持刚体静止。

### 3.2 三大植物学刚性自然规律（严禁违背！）
1. **下胚轴与下部成熟节间永久锚定（Acropetal Internode Locking）**：
   - 真实双子叶/禾本科植物依靠顶端分生组织抽长，已木质化的基部节间绝不会像橡皮筋一样上下拉伸。
   - 算法强制锁定所有 `y <= s1.height * 0.85` 的下部茎环在 Stage 1→2→3→4→5 全程**顶点漂移 `< 1.5 mm`**；拔高仅来自上部新节间由顶端逐节展开。
2. **子叶生命周期独立（Cotyledon Senescence & Abscission）**：
   - 子叶仅在 Stage 1–2 承担光合作用，Stage 2→3 真叶接管后原位变黄干瘪并脱落归零，绝不保留到成熟期充当假底叶。
3. **单曲面移动 UV 分界原位枯萎（In-Place Moving-UV-Partition Leaf Senescence）**：
   - **严禁**把绿叶缩小缩回茎干再放大一片黄叶（违背物理且产生穿帮闪烁）！
   - 每片小叶由同一条连续中脉脊椎与两段无缝衔接的参数区间构成：健康近基段 $t \in [0, F_s]$（采样绿色健康叶 UV 格）与枯黄远端段 $t \in [F_s, 1]$（采样赭黄干枯叶 UV 格），其中移动枯黄锋面：
     $$F_s = \operatorname{clamp}(1 - 1.18\,w_{\text{leaf}},\; 0.04,\; 0.96)$$
   - 在健康期（$w_{\text{leaf}} = 0$）$F_s = 0.96$，整叶翠绿饱满；进入 Stage 4→5（$w_{\text{leaf}}: 0 \to 1$）时，$F_s$ 从叶尖平滑扫向叶基，叶片**保持完整物理长度原位失水下垂（`+0.88 rad`）、内卷收窄（`44%`）并产生干枯扭转（`0.38 rad`）**，分界环两侧顶点坐标 $C^0$ 重合误差 `< 1e-6 m` 且共享同一解析曲面法线，彻底杜绝裂缝与法线折痕。

### 3.3 五层 Q 弹 MG 动画节奏（5-Layer Motion-Graphics Curves）
为兼顾真实生长逻辑与农场游戏鲜活 Q 弹手感，`evaluateCropRigAtStage` 在连续阶段参数 $s \in [0, 5]$ 上叠加五层物理守恒 MG 曲线（且在整数阶段 $s \in \{0,1,2,3,4,5\}$ 处严格归零复位，不影响静态阶段姿势）：
1. **阶段节拍变速曲线 `remapMgStageBeat(s)`**：段首微蓄力（Anticipation）→ 中段 `2.4×` 高速爆发跃迁 → 段尾 `[0.80, 1.0]` 阻尼回弹落稳平台（Settle Plateau）。
2. **整株体积守恒挤压拉伸 `evalMgStagePulse(s)`**：满足体积守恒 $s_y \cdot s_{xz}^2 = 1$（`u = 0.08` 处 `-7%` 蓄力下蹲增宽 → `u = 0.44` 处 `+10.5%` 向上窜高收窄 → `u = 0.86` 平滑归 `1.0`；刚体木桩不参与软体挤压）。
3. **欠阻尼弹簧器官弹出 `evalMgPop(t, overshoot)`**：各器官按自身质量定制过冲幅度 $\omega$（杉木桩入土 `0.18`、叶片舒展 `0.20`、花朵绽放 `0.28`、多汁浆果膨大 `0.28–0.32`）。
4. **茎秆向上行波甩尾 + 叶片惯性拍动（Whip Wave & Pitch Follow-Through）**：跃迁瞬间沿茎高传播滞后相位横向微摆波，叶柄同步产生向下惯性拍动再回弹（`-0.28 rad` → `+0.13 rad` → `0`）。
5. **果实果冻各向异性弹跳（Fruit Jelly Squash-and-Stretch）**：果实坐果膨大时围绕果蒂锚点做 $j_y \cdot j_{xz}^2 = 1$ 的果冻振荡，饱满多汁。

### 3.4 对标《桃花岛》高模烘焙级三通道 PBR 与零折痕解析毛绒法线
1. **1024×1024 4×4 三通道雕刻 PBR 图集 `makeCropPbrMaps(spec)`**：
   - 将 16 个器官语义格（茎秆、杉木桩、子叶、健康叶、枯黄叶、花瓣、花蕊、青果、熟果、枯果、果萼、草莓凹籽、玉米粒、葵花盘等）统一绘制在连续 2D 雕刻高度场上，一次性同步解算：
     - **`BaseColor`（sRGB 手绘色图）**：含中脉/侧脉明暗过渡、叶尖暖黄冷绿体积渐变、木纹年轮与立体果籽高光；
     - **`NormalMap`（OpenGL `+Y` 切线空间软垫法线图）**：由高度场中心差分生成软垫鼓起与叶脉微凹（柔和强度 `amp = nScale * 9.5`，严禁过曝金属噪点）；
     - **`RoughnessMap`（器官差异化粗糙度图）**：熟果表皮高光润泽（`0.22–0.28`）、蜡质健康叶半哑光（`0.48–0.56`）、杉木桩与枯萎组织自然干哑（`0.84–0.90`）。
   - 每格内置 **10% 安全扩边（Zero-Halo Tile Padding）**，并统一采用 `flipY = false` + `userData.gltfTopDown = true`，确保 WebGL、GLB、拆分 glTF、Blender 4.2 与 UE 5.7 FBX 五端 UV 100% 零翻转对齐。
2. **解析光滑毛绒法线（Analytical Plush Normals）**：
   - **严禁**在变形网格上调用 `geometry.computeVertexNormals()`（会把低模三角面棱线与移动 UV 分界线全部暴露为廉价折纸折痕）！
   - 所有作物器官在 `evaluateCropRigAtStage` 中直接输出解析光滑曲面法线（叶片软垫穹顶法线、花冠碗状柔光法线、果实球谐光滑法线），使几千面的实时网格呈现高模烘焙级的圆润柔和受光。

---

## 4. 跨引擎（Unreal Engine 5 / Blender / Unity / Godot）导出契约

核心源码：[src/export-glb.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/export-glb.ts)、[src/export-fbx.ts](file:///e:/YYeGame/GPT/foliage-mass-prototype/src/export-fbx.ts)

1. **`Root` 单骨骼蒙皮强制包装**：
   - UE5（Interchange 与 Legacy FBX 管线）在导入无骨骼网格时会丢弃或无法驱动 Morph Targets 动画轨。因此所有带生长动画的 GLB / Split glTF / FBX 导出**自动挂载单根 `Root` Bone + `SkinnedMesh` 全权重蒙皮**，导入 UE5 即自动识别为 `SkeletalMesh + USkeleton + AnimSequence`。
2. **FBX 7.4 Binary 硬性兼容规则（UE 5.7 `FFbxParser` + `uFBX 0.18.2` 实测通过）**：
   - `DeformPercent` 动画曲线取值范围为 **`[0..100]`**（glTF Morph Weights 为 `[0..1]`）；
   - `KeyAttrDataFloat` 必须以 IEEE-754 `float32` 比特模式存入 `int32[]` 并设置切线标志 `0x00000104`；
   - 外部贴图节点必须同时填充正确的相对路径 `RelativeFilename`（`textures/<Mat>_BaseColor.png`、`_Normal.png`、`_Roughness.png`）；
   - 农场 `multi-clip` 模式下的每段 `AnimationStack`（`01_Sprout`..`06_FullLifecycle`）必须对**全部 30 个 BlendShape 通道**显式写入权重曲线（非当前阶段活跃通道写 `0`），防止引擎切换 AnimSequence 时残留上一阶段的变形权重。

---

## 5. 未来新增植物 / 树木 / 作物的强制接入清单（Agent Checklist）

每当在项目中新增任何植物生成器、新 `TreeKind`、新内置预设（`src/tree/spec.ts` / `src/clay/spec.ts`）或新导出入口时，**必须逐项满足并验证**：

1. **几何元数据完备**：
   - 木本树干/分枝网格设置 `mesh.userData.role = 'wood'` 并写入 `geometry.userData.woodGrowthSpans`（或满足 `TubeSweepBinding` 茎秆命名约定）；
   - 细枝写入 `geometry.userData.twigGrowthSpans`；叶/花/装饰网格设置 `role = 'foliage' | 'particle'` 及语义化 `mesh.name`（含 `flower` / `blossom` / `berry` / `grass` / `fern`）；
   - 新增农场作物（`CropSpecies`）必须在 `src/tree/crop.ts` 中通过 `CropRigData` 构建六阶段植株（含锁定下胚轴、移动 UV 分界小叶、解析毛绒法线与 1024×1024 三通道 PBR 图集）。
2. **探针自检零缺陷**：
   - 调用 `rig.probe(defaultGrowthSpecForAsset(group))`（或 MCP `tree_growth_control({ action: 'probe' })`）：
     - `invariants.nanCount === 0`
     - `invariants.restMaxResidual === 0`（满生长态/成熟态与静态原模型 100% 零残差重合）
     - 动态生长位移有效（树/粘土植物 `t=0` 体积显著小于 `t=1`；农场作物 Stage 1→4 株高与冠幅自然递增，Stage 1→5 下胚轴漂移 `< 1.5 mm`）。
3. **默认导出含生长动画**：
   - 所有工作台导出弹窗（`bindGlbExportPopover`）与 MCP 导出工具（`tree_export_glb`、`scene_export_glb`、`clay_export_glb`）及脚本导出（`exportAnimatedPlantGlb`）必须保持**默认开启生长动画导出**。
4. **全预设自动化门禁必过**：
   - 运行 `npm test`（其中 `tests/growth.test.ts` 会自动遍历 **100% 内置植物/作物预设 `presetIds` 与粘土植物预设** 执行生长绑定与残差断言；任何漏接生长动画的新预设都会直接阻断 CI）。

---

## 五、农场作物七大植物学体制（7 Botanical Bauplans）与游戏空间美学架构（`src/tree/crop-architecture.ts`）

针对低矮莲座与丛生农场作物易出现的“叶片摊饼重叠、三出复叶自交穿模、缺乏 3D 冠心纵深、果实被叶片遮埋、五瓣圆花折纸菱形化”五大痛点，联合 GPT 与 DeepSeek 并全量对标《桃花岛》21 款商业蔬菜模型（`ShuCai001..007`），在底层架构 `src/tree/crop-architecture.ts` 固化了五层数学与空间美学引擎，所有既有及后续新增作物（现已覆盖 `tomato`、`strawberry`、`carrot`、`cabbage`、`pumpkin`、`eggplant`、`chili`、`sunflower`、`corn` 共 9 款）**必须统一接入**：

1. **七大标准植物学体制（`CROP_BAUPLANS`）与风格化叶片预算（`resolveStylizedLeafBudget`）**：
   - `trifoliate-rosette`（草莓）：`4–6` 根三层抛物线叶柄 × `3` 片楔基小叶 + 正前方 `~85°` 剧场式挂果视窗（严禁 10 柄 30 叶扁平摊饼）；
   - `taproot-rosette`（胡萝卜/萝卜）：破土高耸圆锥肉质根肩（`height : width ≈ 1.45 : 1`）+ `5–6` 片喷泉式外拱羽裂叶（顶视留白孔隙率 `> 32%`）；
   - `heading-rosette`（包菜/甘蓝）：浑圆微卵形黄绿玉白菜心 + 外径之外（`radialOffset >= 0.98 * headRad`，零穿球露眉）抱球领叶 + `4` 片 `90°` 十字展开翡翠托盘外叶；
   - `creeping-gourd`（南瓜/瓜类）：舞台正中八棱缎面主瓜（`roughness ≈ 0.46`）+ 紧贴后侧肩部的 C 形匍匐蔓与短弯叶柄（`7–10 cm`）五裂掌状瓜叶背景墙；
   - `staked-solanaceae`（番茄/甜椒/茄子）：Stage 2 扎入杉木圆桩 + 合轴螺旋主茎（每节独立锚定，黄金角 `137.5°` 错落）+ 错层开放侧视窗挂果；
   - `upright-monocot`（甜玉米）：严格遵循单子叶**一节一叶**（`nodeIdx = k + 1`）+ `180° + 32°` 螺旋二列互生拱剑叶（严禁多片长剑叶挤在同一茎节）；
   - `capitulum-stalk`（向日葵）：粗壮棱茎 + 具柄心形互生大叶 + 顶端向光花盘。
2. **对称剧场三层错落叶镶嵌（`planRosetteLeafMosaic`）与向顶外先内后展开序**：
   - 将除正前英雄视窗（`heroCameraAzimuth`）外的弧段均分为 $N$ 个方位扇区，强制相邻扇区交替分配 **外层低展（Tier 0）→ 中层拱起（Tier 1）→ 后冠高耸（Tier 2）**（`buildParaboloidPetioleSegments` 抛物线叶柄轨迹），且严格按 `sOn(Tier 0) < sOn(Tier 1) < sOn(Tier 2)` 萌发，从根源消除 Stage 1→4 展开途中的路径交叉穿模。
3. **三出复叶零间隙楔基防自交定理（`solveCompoundLeafletFan`）与手性风车圆瓣花（Chiral Pinwheel Obovate Petals）**：
   - 复叶小叶必须在网格基部（`u < 0.12`）自带窄小叶柄段并以 `radialOffset ≈ 1.5 mm` 实体插接于叶柄顶端（**严禁**悬空外推 `2–3 cm` 造成断叶悬浮），配合 `u ∈ [0.12..0.50]` 楔形窄基、`±65°` 侧分角与 `±21°` 二面角上翻形成清晰 V 形透气缺口；
   - 蔷薇科/十字花科等圆瓣花（`!isPointedStar && petalCount <= 10`）采用 **12 顶点圆弧倒卵花瓣拓扑**，并对每片花瓣施加同手性左右边缘法向微倾（右缘 `+0.44 * pThk`、左缘 `-0.44 * pThk`），完美解决奇数 5 瓣花循环叠压时的共面闪烁（Z-fighting）。
4. **构建期 `< 1.5 ms` 3D 有向叶带碰撞松弛与冠心 3D AO 色彩层级**：
   - `buildCropPlant` 末尾统一运行 `relaxCropSpatialLayout`（跨 `s ∈ {2.3, 3.1, 4.0}` 执行 6 轴有向叶带 SAT 排斥与 3/4 镜头挂果视锥拨叶）与 `applyCropSpatialColorHierarchy`（向 `COLOR_0` 烘焙深翠冷调冠心 3D 环境光遮蔽 `AO_crown`、内层嫩黄绿→外层深翠绿叶龄明度冷暖梯度，并保持果实与花朵 `1.00` 焦点纯度）。
5. **CI 自动化空间美学硬门禁（`auditCropSpatialQuality`）**：
   - 任何新增或修改的 `crop-*` 预设必须通过 `tests/growth.test.ts` 的空间质量门禁：`severeCollisionPairs === 0`（零严重叶片穿插）、`topPorosity >= 0.22`（低矮莲座 `>= 0.32` 呼吸留白）、`leafVerticalStratificationM >= 0.035 m`（真实 3D 高度分层）、`heroFruitVisibility >= 0.70`（果实不被叶片掩埋）。

---

## 六、农场作物可采摘果实分离架构（骨骼分离 + 网格分体 + 独立掉落物导出）

为满足农场游戏运行时交互（逐颗采摘果实、果蒂摇晃反馈、采摘粒子定位、物理掉落与背包物品展示），`src/tree/crop.ts`、`src/tree/assemble.ts`、`src/export-glb.ts` 与 `src/export-fbx.ts` 全链路内置三合一无损果实分离管线（覆盖全部 9 种农场作物，且与 `30` 形态键 `6` 段生长动画栈 100% 兼容）：

1. **植物学器官无损归组（Zero-Loss Organ Partitioning）**：
   - 构建期在完成 `relaxCropSpatialLayout`、Stage 4 成熟基准态求值与 `applyCropSpatialColorHierarchy` 后，按三角面与紧凑顶点重映射将整株无损拆分为：
     - **`Crop_Body`（植株本体，`boneIndex = 0 -> Root`）**：杉木桩、下胚轴、主茎、叶柄、果梗（Pedicel/Peduncle）、子叶、真叶与早落花冠；
     - **`Fruit_01 .. Fruit_0N`（独立果实部件，`boneIndex = k -> Bone_Fruit_0k`）**：每颗果实的果肉主体 + 随果摘下的宿存结构（茄果/草莓/南瓜的宿存绿果萼 `isCalyx`、甜玉米的 3 片外剥苞叶 `corn-husk`、向日葵的花盘与金黄舌状花冠/总苞；胡萝卜肉质直根与包菜结球菜心作为 `Fruit_01` 主收获体），局部坐标原点精准置于 Stage 4 果蒂挂接点 `pivot = [px, py, pz]`。
   - 运行时与形态键烘焙通过 `rig.evalCache` 共享单次整株求值结果，`Crop_Body` 与全部 `Fruit_01..0N` 零额外求值开销、零接缝残差（`restStage4Residual === 0`）。
2. **三种游戏引擎导出与采摘交互模式（GLB / Split glTF / UE5 FBX 7.4 全格式一致）**：
   - **单网格骨骼采摘（`mode: 'merged'`，默认推荐，1 Draw Call）**：合并为单个 `SkeletalMesh`（单材质），自动绑定 `Root` 父骨骼与 `Bone_Fruit_01 .. Bone_Fruit_0N` 子骨骼（`Transform = M_world(bone)^-1`）。游戏内保持 1 Draw Call 播放全部 6 段生长动画，采摘第 $k$ 颗果实时直接调用 `HideBoneByName("Bone_Fruit_01")` 或将 `Bone_Fruit_01` 缩放至 `(0,0,0)` / 绕果蒂旋转摇晃，并通过 `GetSocketLocation("Bone_Fruit_01")` 在果蒂位置生成掉落物。
   - **独立子网格分体（`mode: 'separate'`）**：导出 `Crop_Body` + 独立命名的 `Fruit_01 .. Fruit_0N` 子网格（静态或带完整 6 段生长动画均可，通过 `VS_MeshNameWriter` 同步写入 glTF `nodes[].name` 与 `meshes[].name`），供引擎直接 `DestroyComponent` / `SetVisibility(false)` 或拆解为独立 Actor。
   - **独立采摘果实掉落物（`stageExportMode: 'picked-fruit'`，可选 `pickedFruitIndex`）**：不受当前视口所处生长阶段影响，直接提取 Stage 4 饱满成熟单果（含宿存果萼/苞叶），自动将 XZ 居中至 `(0, 0)`、底部精准接地 `minY = 0`，导出为干净静态单网格资产（供手持、物理抛落、果篮堆叠与 UI 图标使用）。
3. **工作台与 Agent MCP 直控接口**：
   - **工作台 UI**：`broadleaf.html` 底部 `🌱 生长` 坞站内置 `🧺 采摘测试` 实时摘果/恢复药丸按钮；导出弹窗 `#glb-opt-stage-mode` 内置 `🍎 单独导出采摘果实`。
   - **Agent MCP**：`tree_get_spec` 与 `tree_growth_control` 直接返回 `harvestFruits` 清单（含 `id`、`boneName`、`meshName`、`pivot`、`center`、`radius`、`ripeAtStage4`、`harvested`）；`tree_growth_control` 支持 `harvestFruits` / `restoreFruits` / `harvestAllFruits` / `resetHarvestFruits`；`tree_export_glb` 支持 `mode: "merged" | "separate"`、`stageExportMode: "picked-fruit"`、`pickedFruitIndex` 与 `keepPreviewHarvestState`。
