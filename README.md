# Codes to CPH（GitHub 官方仓库）

为基于 [HydroOJ](https://github.com/hydro-dev/Hydro) 搭建的 [DMY newoj](https://newoj.daimayuan.top)、[周赛平台](https://bs.daimayuan.top) 提供与 Competitive Companion 同样的「一键导入题目到编辑器」服务。

目前已支持：**DMY newoj / HydroOJ、周赛平台、Codeforces、AtCoder、洛谷**。

## 安装使用

1. 安装篡改猴（Tampermonkey），导入本仓库的 [`DMY to CPH.user.js`](https://github.com/Huo-Tian/Codes-to-CPH/releases/latest)（其他如暴力猴、Greasemonkey 未测试，欢迎在 Issues 反馈结果）。
2. 打开支持站点的题目页，右下角出现面板后点击「导入 VS Code」「导入 Sublime」或「同时导入两个编辑器」。

### Sublime Text

下载 `CPH-NG.sublime-package`，放到 `C:\Users\<用户名>\AppData\Roaming\Sublime Text\Installed Packages`，重启即可使用。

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
- `CPH-NG.sublime-package` 接收端无需改动，按 `tests` 数组 1:1 写入

遇到问题请提 [Issue](https://github.com/Huo-Tian/Codes-to-CPH/issues)。
