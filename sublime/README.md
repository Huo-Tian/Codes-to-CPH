# Codes to CPH for Sublime Text

> 非官方移植，基于 [langningchen 的 CPH-NG](https://github.com/langningchen/cph-ng)（AGPL-3.0-only）0.7.13 修改，原作者 Langning Chen。本项目不是 CPH-NG 官方发布的 Sublime 版本。

Sublime Text 4 的原生 Python 竞赛编程插件。它从 CPH-NG 0.7.13 的核心工作流移植而来：C/C++、Rust、Java、Python、JavaScript 的编译/执行；样例管理；AC/WA/TLE/OLE/RE/CE 判定；测试用例文件夹导入；快捷键与可选保存后运行。

## 安装

将 `Codes-to-CPH-Sublime` 文件夹复制至 Sublime Text 的 `Packages` 目录，或下载 `Codes-to-CPH-Sublime.sublime-package` 放入 `Installed Packages`。重启 Sublime Text。

在命令面板中输入 `Codes to CPH`。请先保存源文件，再执行「创建/重置当前题目」。题目数据保存在源文件同级的 `.cph-sublime/<filename>.json`，编译缓存为 `.cph-sublime/bin/`；不会改写原版 CPH-NG 的 `.cph-ng` 数据。

升级提示：从旧版 `CPH-NG.sublime-package` 升级时，请删除旧包，并按需将原来的 `CPH-NG.sublime-settings` 中自定义项迁移到 `Codes-to-CPH-Sublime.sublime-settings`。

## 快捷键

- `Ctrl+Alt+B`：运行全部样例
- `Ctrl+Alt+T`：添加样例

## Competitive Companion

插件载入后默认在 `http://127.0.0.1:27121` 接收 [Competitive Companion](https://github.com/jmerle/competitive-companion) 的 POST 请求，也兼容 **DMY To CPH** 的 HydroOJ/大码园发送格式。请在浏览器扩展或脚本中将 Sublime Text 端口设为 `27121`，并先在 Sublime 打开项目文件夹；点击发送后，插件会自动在项目根目录创建以题名命名的 `.cpp` 文件，并导入题名、链接、时限、内存限制和样例。若文件名冲突，会自动追加序号，绝不会覆盖现有代码。

可在设置中关闭服务或改为其他端口。默认仅绑定 `127.0.0.1`，不会暴露给局域网。`competitive_companion_import_mode` 可改为 `active_file`，让接收的数据覆盖导入到当前已保存源文件；`competitive_companion_source_extension` 可设置默认语言扩展名。

自动创建的 C++ 文件默认包含一个可编译的 `main` 模板。可通过 `competitive_companion_source_template` 换成自己的竞赛模板。

## 已实现的对应功能

- 本地语言编译与编译错误输出；运行时错误、超时、输出超限和空白符宽松比较。
- 手工样例、`*.in` + 同名 `*.ans` / `*.out` 的批量导入，以及 Competitive Companion 自动接收。
- 可在 `Preferences → Package Settings → Codes to CPH → Settings` 修改编译器、参数、时限和保存后自动运行。

## 差异与限制

Sublime 没有 VS Code 的 Webview、语言模型工具和活动栏 API，因此没有原侧栏、AI 工具和结果 GIF。此初版也没有复刻 CPH-NG 的专用 binary 数据格式、平台自动提交、SPJ/交互题和对拍；它不会改写既有 `.cph-ng` 文件。输出比较采用 token（空白符不敏感）模式。

## 许可证

本 Sublime 移植部分以 **AGPL-3.0-only** 发布（与上游 CPH-NG 一致），详见仓库根目录的 `LICENSE`；保留原作者 Langning Chen 的署名。仓库中的油猴脚本 `DMY to CPH.user.js` 是独立原创部分，以 Apache-2.0 发布，见 `LICENSE-USERSCRIPT`。
