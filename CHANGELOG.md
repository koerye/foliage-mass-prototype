# 版本更新日志（Changelog）

本文件记录 **Vegetation Studio (`foliage-mass-prototype`)** 的正式版本变更。早期详细研发迭代归档见 [docs/CHANGELOG.md](docs/CHANGELOG.md)。

---

## [v1.2.0] - 2026-12-02

本版本为大型创作工作台与生态扩展更新：新增 **Clay Studio（粘土植物工作台）** 全栈与水密保型 QEM 实时减面/LOD、**Sketch Studio（3D 画线造树工作台）**、**全工作台 Blender 一键桥接 v1.1**、**生态分类 + 水底植物 + 攀爬藤蔓引擎**、**Rock Studio C2 风格化石型**，并将内置 MCP 工具扩展至 **31 个**。

### ✨ 新增功能

#### 1. 独立粘土植物工作台（`clay.html` · Clay Studio）
- **23 套实心哑光软陶粘土预设（零平面 Alpha 叶卡）**：覆盖 7 乔木（层叠云瓣松、圆冠橡树、展枝古树、三球椴树、白桦球冠、火焰柏、金秋枫树）、3 灌木、5 草蕨、6 林地小品（年轮树桩、圆润卵石、苔藓土包、蘑菇丛、卧地原木、堆叠木柴）与 2 套展示台（林地微景 + 复刻微缩森林舞台），配 11 套纯 TS 256px 哑光粘土 PBR 纹理（`Mat_Clay_*`）。
- **经 3D 扫描校准的 V3 粘土树木结构算法**：基于真实植物主干-板根-分枝骨架，使用窄带 IQ 椭球 SDF 多项式光滑并集 + Surface Nets + Taubin 光顺 + 解析凹缝 AO 构建无拼接硬缝的一体云冠，搭配 44° 陡垂沟槽松裙与雕刻树皮纹理。
- **Route B 三层可编辑创作引擎**：
  - **Layer 1 · 70 项正交全参数系统**：按资产分类动态展开（支持一键查看全部 70 项），跨预设自由混搭树皮材质（雕刻/白桦/柔和光滑）、树冠拓扑（一体融合/多簇云团/松裙/柏柱/无冠）、表面 3D 花朵/浆果与根部卵石/蘑菇/绿草配饰，配 35 步 `Ctrl+Z/Y` 撤销重做。
  - **Layer 2 · 3D 视口直接交互塑形**：支持 `☁️ 云团` / `🌿 分枝` / `🧩 积木` 三种 3D 手柄拖拽（`Shift` 锁垂直 Y 轴、`Delete` 删除、左下浮动编辑坞站），拖拽云团实时触发 SDF 光滑融合，覆写无损持久化至 JSON / 预设库 / 场景组装。
  - **Layer 3 · 声明式 10 原语无代码蓝图引擎**：内置 `trunk / branch / sdfHull / coniferTier / cypressBody / leafCluster / flowerScatter / log / pebble / mushroom` 10 种水密实心原语，支持任意预设一键解包为蓝图，附带 4 套零代码新物种示范（🌸 樱花古树 / 🌴 热带椰子树 / 🌵 仙人掌盆景 / 🍄 奇幻红伞蘑菇树）。
- **水密保型 QEM 实时减面与多档 LOD 优化**：
  - 实现纯 TS Garland-Heckbert 对称 4×4 误差二次型边折叠减面器（`src/clay/decimate.ts`），带严格拓扑 Link Condition、法线翻转拦截（`dot < 0.22`）、空间焊接与 UV 接缝保护，并保留小体块最小立体体积底线。
  - 顶置「面数优化 · LOD」面板（蓝图页签同步内置快捷栏）：提供 4 档预设（`高模 0%` / `标准游戏 42%` / `手游轻量 68%` / `远景 LOD 85%`）、精确 `目标面数 + 自动优化` 二分求解器、`QEM 减面强度 (0~0.90)`、`低模硬面晶面感 (facetStyle 0~1)`、`保护 UV 接缝` 开关，并接入一键导出 **`LOD0~LOD3.zip`**。
- **全站贯通**：顶栏导航 + `CmdOrCtrl+5` + 共享预设库 `scope: 'clay'` + 场景组装 `kind: 'clay'` 混合摆放与 GLB 导出。

#### 2. 3D 画线造树工作台（`sketch.html` · Sketch Studio）
- **三层 3D 磁吸画笔**（`src/sketch/snap.ts`）：空画布原点接地吸附、悬停主干/分枝按屏幕半径实时吸附并锁定 3D 绘画深度平面（任意旋转视角多面画枝不漂移）、起笔偏离或逆向绘画自动识别近端并平滑贴合接枝。
- **画线转树引擎**（`src/sketch/sketch-to-tree.ts`）：完整保留手绘曲线，按管状法则自动生成渐变树干与枝条、可选单视角 3D 纵深微展与子枝自动补全，直通风格化叶卡/微风/导出/Blender 桥接；支持画笔/选枝/橡皮、35 步撤销重做、7 种树种风格与 3 套示范草图，快捷键 `CmdOrCtrl+6`。

#### 3. 全工作台 Blender 一键桥接口（v1.1）
- 新增 Blender 插件与自举脚本（`blender/vegetation_studio_bridge.py` v1.1，兼容 Blender 3.6–4.5+）及共享后端中间件（`scripts/blender-bridge-plugin.mjs`），覆盖树木 / 场景 / AI / 石头 / 粘土 / 画线 6 大工作台。
- 支持 `127.0.0.1:27895` 实时热推送、自动检测拉起 Blender GUI、一键安装插件与双模式导出：
  - **`raw`（无添加导出）**：原生 GLB/glTF/FBX 零改动导入；
  - **`lookdev`（还原渲染导出）**：自动重建双面透光叶卡材质节点（彻底消除背面黑块与纸片穿插边）、工作台同款主光/补光/天空世界与 `Khronos PBR Neutral` 色彩管理。

#### 4. 生态分类、水底植物与攀爬藤蔓引擎（M1–M5）
- **生态分类体系**（`src/ecology.ts`）：统一 `全部 / 森林 / 陆地 / 水植物 / 藤蔓 / 岩石` 生态筛选，贯通树木工作台、场景组装、AI 预设库与 MCP `ecoCategory`。
- **水底植物引擎**（`src/tree/underwater*.ts`）：新增 S 形波纹中肋海带、多级圆梢分枝珊瑚、中空管腔 PBR 海绵 3 类形态共 10 套预设、LOD0–3、`underwater-reef` 群落展示案例与 `浅海珊瑚光` 氛围。
- **攀爬藤蔓引擎**（`src/tree/vine*.ts`、`src/assembly/glb-host-store.ts`）：实现 `HostMeshIndex` 三角网格空间吸附攀爬、Zero-Halo 卷叶/5 瓣花卡、安全 `.glb`/`.gltf` 自定义宿主导入、3D 控制点编辑与撤回/重做，新增 `vine-tree` / `vine-rock` / `vine-wall` 三套案例。

#### 5. Rock Studio C2 新石型与 MCP 工具扩展
- **Rock Studio 路线 C2**（`src/rock-v2/poly-{csg,pbr}.ts`）：新增风格化石灰岩卵石（`limestone-pebble-c2`）与红砂岩解理巨柱（`terracotta-monolith-c2`）及对应单测。
- **MCP 服务端升级至 31 个工具**（`mcp/tools.mjs`）：新增 7 个专属 Clay 工具（`clay_list_presets` / `clay_load_preset` / `clay_get_spec` / `clay_set_params` / `clay_edit_structure` / `clay_optimize_lod` / `clay_export_glb`）及 `blender_send_asset`，`studio_switch` 扩展支持 `clay` 与 `sketch`。
- **4 层 170 项 E2E 测试套件**（`scripts/e2e/`）：覆盖全工作台回归、边界值、GLB 规范校验与 Blender Cycles 自动验证。

### ✅ 质量与验收
- `npx tsc --noEmit`：0 错误；`npm run build`：199 模块构建通过。
- `npx vitest run`：**36/36 测试文件 · 548/548 项全部通过**（含 `tests/clay.test.ts` 22 项、`tests/sketch-tree.test.ts`、`tests/blender-bridge.test.mjs`、`tests/ecology.test.ts`、`tests/underwater.test.ts`、`tests/vine.test.ts`、`tests/rock-c2-stylized-archetypes.test.ts`）。
- 实机打包版 `Vegetation Studio.exe`（目录版 + 便携版）31 工具 MCP 全链路与 **Blender 4.2.0 Cycles AgX** 独立重载视觉验收通过；`user-presets/`、`user-textures/` 与桌面 `data/` 零改动零丢失。

---

## [v1.1.0] - 2026-11-27

- **PhotoCraft PBR 岩石贴图 & 风格化 16 植物高精库**：新增 15 张 512×512 Zero-Halo 手绘 Alpha 贴图与 16 套高精植物预设（支持 5 种空间排布算法与高度/水平错落防穿插）；新增 Rock Studio 路线 C2 显式布尔与 512 PBR 烘焙（含阶梯方巨岩、苔藓层叠方巨岩）及石头预设库管理。
- **交互体验升级**：统一预设库单击实时预览零滑步切换，同步精选默认预设覆盖。

## [v1.0.0] - 2026-11-25

- **Electron 桌面双模版 + 内置 MCP 服务端**：支持热更新开发、一键打包 Windows 目录版/单文件便携版 `.exe` 与 23 个结构化 MCP 工具。
- **全能植被与场景生态闭环**：涵盖阔叶/针叶/棕榈/竹子/荷花/花丛/灌木/草蕨、SpeedTree 风格枝干与 3D 树叶直接编辑、自定义法线投射与 3D 笔刷、树干褶皱雕刻 v3、Substance 风格贴图节点工坊 v2、AI 丢图生成、Rock Studio、Scene Studio 场景组装（RVT 刷草/地形笔刷/远景 LOD）与 GLB / glTF+TEX / FBX+TEX / `LOD0~LOD3.zip` / 透明底 PNG 多格式导出。
