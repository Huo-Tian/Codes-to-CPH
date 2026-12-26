# Codes to CPH（GitHub 官方仓库）

为基于 [HydroOJ](https://github.com/hydro-dev/Hydro) 搭建的 [DMY newoj](https://newoj.daimayuan.top)、[周赛平台](https://bs.daimayuan.top) 提供与 Competitive Companion 同样的「一键导入题目到编辑器」服务。

目前已支持：**DMY newoj / HydroOJ、周赛平台、Codeforces、AtCoder、洛谷**。

## Sublime 移植版与许可证

Sublime 版名为 **Codes to CPH for Sublime Text**——**非官方移植，基于 [langningchen 的 CPH-NG](https://github.com/langningchen/cph-ng)（AGPL-3.0-only）0.7.13 修改**，原作者 Langning Chen。本项目不是 CPH-NG 官方发布的 Sublime 版本；与上游一样保留原作者署名，介绍中提到 CPH-NG 仅用于说明来源。

- **Sublime 移植部分**（`sublime/` 源码与 `Codes-to-CPH-Sublime.sublime-package`）：**AGPL-3.0-only**，完整文本见 [`LICENSE`](LICENSE)。
- **油猴脚本**（`DMY to CPH.user.js`）：独立原创、未使用 CPH-NG 代码，单独以 **Apache-2.0** 发布，见 [`LICENSE-USERSCRIPT`](LICENSE-USERSCRIPT)。

## 安装使用

1. 安装篡改猴（Tampermonkey），导入本仓库的 [`DMY to CPH.user.js`](https://github.com/Huo-Tian/Codes-to-CPH/releases/latest)（其他如暴力猴、Greasemonkey 未测试，欢迎在 Issues 反馈结果）。
2. 打开支持站点的题目页，右下角出现面板后点击「导入 VS Code」「导入 Sublime」或「同时导入两个编辑器」。

### Sublime Text（Codes to CPH for Sublime Text）

下载 `Codes-to-CPH-Sublime.sublime-package`，放到 `C:\Users\<用户名>\AppData\Roaming\Sublime Text\Installed Packages`，重启即可使用；也可以把 `sublime/` 文件夹复制到 `Packages` 目录。命令面板与菜单使用 `Codes to CPH` 前缀，设置文件为 `Codes-to-CPH-Sublime.sublime-settings`。

从旧版 `CPH-NG.sublime-package` 升级时，请先删除旧包，并按需迁移原有设置。

### VS Code

安装由 langningchen 老师编写的 **CPH-NG** 插件，并将监听端口改为 **27122**：

1. 按 `Ctrl + ,` 打开设置；
2. 搜索 `CPH-NG`；
3. 在 Competitive Companion 的「Companion: Listen Port」中把 `27121` 改为 `27122`。

## 面板功能

- **收起到侧边**：点击标题栏「收起 ›」，面板缩成贴右边缘的竖排小把手「‹ CPH」，不再遮挡题面；展开/收起状态自动记住。
- **双主题**：默认**冰透玻璃**风格（冰蓝半透明 + 毛玻璃 + 圆角），点击「◇ 透明」可一键切回**纯透明果味**风格，主题选择自动保存。

## 版本

当前版本：**6.0.6**（详见 [Releases](https://github.com/Huo-Tian/Codes-to-CPH/releases)）

- 6.0.6：新增冰透玻璃风格面板，支持一键切换纯透明主题
- 6.0.5：修复洛谷只读取一组样例（读取内嵌 JSON 中的全部样例），修正题名与限制
- 6.0.3：修复 Codeforces 样例换行丢失与非 AtCoder 站点样例重复读入
- `Codes-to-CPH-Sublime.sublime-package` 接收端无需改动，按 `tests` 数组 1:1 写入

遇到问题请提 [Issue](https://github.com/Huo-Tian/Codes-to-CPH/issues)。
