"""Codes to CPH for Sublime Text - local competitive-programming runner.

Non-official Sublime Text port based on langningchen/cph-ng 0.7.13
(https://github.com/langningchen/cph-ng), originally written by Langning Chen.
Modified by HuoTian on 2026-12-26.

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU Affero General Public License as published by the Free
Software Foundation, version 3 (AGPL-3.0-only).  See the LICENSE file in the
repository root for the full text.  There is NO WARRANTY; see the LICENSE.

Compatible with Sublime Text 4 / Python 3.8+.  Project data are stored next to
the source under .cph-sublime/ and never overwrite the upstream CPH-NG's
.cph-ng data.
"""
import json
import os
import queue
import re
import shlex
import socket
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
import subprocess
import threading
import time
import traceback
import urllib.parse

import sublime
import sublime_plugin


SETTINGS = "Codes-to-CPH-Sublime.sublime-settings"
DATA_DIR = ".cph-sublime"
PANEL = "codes_to_cph"
_running = None
_server = None
_server_thread = None
_pending_companion = queue.Queue()


class _ThreadedHTTPServer(ThreadingMixIn, HTTPServer):
    """Avoid ThreadingHTTPServer: it is absent in older Sublime Python builds."""
    daemon_threads = True


def settings():
    return sublime.load_settings(SETTINGS)


def source_file(window):
    view = window.active_view()
    path = view.file_name() if view else None
    if not path:
        sublime.error_message("Codes to CPH: 请先保存当前源文件。")
    return path


def data_path(src):
    root = os.path.dirname(src)
    folder = os.path.join(root, DATA_DIR)
    os.makedirs(folder, exist_ok=True)
    return os.path.join(folder, os.path.basename(src) + ".json")


def default_problem(src):
    return {"version": 1, "source": src, "name": os.path.basename(src),
            "url": "", "time_limit_ms": settings().get("time_limit_ms", 2000),
            "tests": []}


def load_problem(src):
    path = data_path(src)
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data.get("tests"), list):
            return data
    except (OSError, ValueError):
        pass
    return default_problem(src)


def save_problem(src, problem):
    with open(data_path(src), "w", encoding="utf-8", newline="\n") as f:
        json.dump(problem, f, ensure_ascii=False, indent=2)


def panel(window):
    out = window.create_output_panel(PANEL)
    out.set_syntax_file("Packages/Text/Plain text.tmLanguage")
    return out


def show(window, text, clear=True):
    out = panel(window)
    if clear:
        out.run_command("select_all")
        out.run_command("right_delete")
    out.run_command("append", {"characters": text})
    window.run_command("show_panel", {"panel": "output." + PANEL})


def split_args(value):
    return shlex.split(value, posix=(os.name != "nt")) if value else []


def companion_problem(payload, src):
    """Convert Competitive Companion's documented JSON request to our format."""
    old = load_problem(src)
    tests = []
    for index, test in enumerate(payload.get("tests", []), 1):
        if not isinstance(test, dict):
            continue
        tests.append({"name": "样例 " + str(index),
                      "input": str(test.get("input", "")),
                      "output": str(test.get("output", "")), "disabled": False})
    limit = payload.get("timeLimit", old.get("time_limit_ms", settings().get("time_limit_ms", 2000)))
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = settings().get("time_limit_ms", 2000)
    return {"version": 1, "source": src,
            "name": str(payload.get("name") or os.path.basename(src)),
            "url": str(payload.get("url") or ""), "group": str(payload.get("group") or ""),
            "memory_limit_mb": payload.get("memoryLimit"), "time_limit_ms": limit,
            "tests": tests}


def companion_source_path(window, payload):
    """Return a safe new source path for Companion/Hydro imports."""
    folders = window.folders()
    if not folders:
        return None
    extension = str(settings().get("competitive_companion_source_extension", "cpp")).lstrip(".")
    title = str(payload.get("name") or "problem")
    # Windows-invalid characters plus whitespace collapse; retain Chinese titles.
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title)
    stem = re.sub(r'\s+', "_", stem).strip("._ ") or "problem"
    root = folders[0]
    candidate = os.path.join(root, stem + "." + extension)
    number = 2
    while os.path.exists(candidate):
        candidate = os.path.join(root, "%s_%d.%s" % (stem, number, extension))
        number += 1
    return candidate


def create_companion_source(window, payload):
    path = companion_source_path(window, payload)
    if not path:
        return None
    template = settings().get("competitive_companion_source_template", "")
    try:
        with open(path, "x", encoding="utf-8", newline="\n") as f:
            f.write(template)
        window.open_file(path)
        return path
    except (OSError, IOError):
        return None


def import_companion_payload(payload):
    window = sublime.active_window()
    if not window:
        _pending_companion.put(payload)
        return
    src = None
    mode = settings().get("competitive_companion_import_mode", "auto_create")
    if mode == "active_file":
        view = window.active_view()
        src = view.file_name() if view else None
    if not src:
        src = create_companion_source(window, payload)
    if not src:
        _pending_companion.put(payload)
        sublime.error_message("Codes to CPH: 已收到题目，但没有可用工作区，无法创建源文件。请先打开项目文件夹后执行“导入待接收题目”。")
        return
    problem = companion_problem(payload, src)
    save_problem(src, problem)
    sublime.status_message("Codes to CPH: 已从 Competitive Companion 导入 %d 个样例" % len(problem["tests"]))
    show(window, "Codes to CPH: 已导入 Competitive Companion 题目\n名称: %s\n样例: %d\n" % (problem["name"], len(problem["tests"])))


class _CompanionHandler(BaseHTTPRequestHandler):
    server_version = "Codes-to-CPH-Sublime/1.0"
    def log_message(self, fmt, *args):
        return
    def _reply(self, status, body):
        encoded = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.end_headers()
    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 10 * 1024 * 1024:
                raise ValueError("无效的请求大小")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict) or not isinstance(payload.get("tests"), list):
                raise ValueError("不是 Competitive Companion 题目数据")
            sublime.set_timeout(lambda: import_companion_payload(payload), 0)
            self._reply(200, '{"status":"ok"}')
        except Exception as e:
            self._reply(400, json.dumps({"status": "error", "message": str(e)}, ensure_ascii=False))


def start_companion_server():
    global _server, _server_thread
    if _server is not None or not settings().get("competitive_companion_enabled", True):
        return
    host = settings().get("competitive_companion_host", "127.0.0.1")
    port = int(settings().get("competitive_companion_port", 27121))
    try:
        _server = _ThreadedHTTPServer((host, port), _CompanionHandler)
        _server_thread = threading.Thread(target=_server.serve_forever, daemon=True)
        _server_thread.start()
        print("Codes to CPH: Competitive Companion listening on http://%s:%d" % (host, port))
    except OSError as e:
        _server = None
        print("Codes to CPH: Competitive Companion server unavailable: " + str(e))


def plugin_loaded():
    start_companion_server()


def plugin_unloaded():
    global _server
    if _server:
        _server.shutdown()
        _server.server_close()
        _server = None


def language_command(src):
    ext = os.path.splitext(src)[1].lower()
    cache = os.path.join(os.path.dirname(src), DATA_DIR, "bin")
    os.makedirs(cache, exist_ok=True)
    base = os.path.splitext(os.path.basename(src))[0]
    exe = os.path.join(cache, base + (".exe" if os.name == "nt" else ""))
    s = settings()
    if ext in (".cpp", ".cc", ".cxx", ".c"):
        compiler = s.get("cpp_compiler", "g++") if ext != ".c" else s.get("c_compiler", "gcc")
        args = s.get("cpp_compiler_args", "-O2 -std=c++17 -Wall") if ext != ".c" else s.get("c_compiler_args", "-O2 -std=c11 -Wall")
        return [compiler] + split_args(args) + [src, "-o", exe], [exe]
    if ext == ".rs":
        return [s.get("rust_compiler", "rustc")] + split_args(s.get("rust_compiler_args", "-O")) + [src, "-o", exe], [exe]
    if ext == ".java":
        return [s.get("java_compiler", "javac"), src], [s.get("java_interpreter", "java"), "-cp", os.path.dirname(src), base]
    if ext == ".py":
        return None, [s.get("python_interpreter", "python"), src]
    if ext in (".js", ".mjs"):
        return None, [s.get("javascript_interpreter", "node"), src]
    raise ValueError("不支持的文件类型: " + ext)


def execute_process(command, cwd, input_text=None, timeout=None):
    """subprocess.run compatibility for Sublime's older bundled Python."""
    process = subprocess.Popen(command, cwd=cwd, stdin=subprocess.PIPE,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    try:
        # Python 3.3+ supports communicate(input, timeout); fall back for older hosts.
        try:
            stdout, stderr = process.communicate(input_text, timeout=timeout)
        except TypeError:
            started = time.time()
            if input_text:
                process.stdin.write(input_text)
            process.stdin.close()
            while process.poll() is None:
                if timeout is not None and time.time() - started > timeout:
                    process.kill()
                    stdout, stderr = process.communicate()
                    return process.returncode, stdout or "", stderr or "", True
                time.sleep(0.02)
            stdout, stderr = process.communicate()
        return process.returncode, stdout or "", stderr or "", False
    except subprocess.TimeoutExpired:
        process.kill()
        stdout, stderr = process.communicate()
        return process.returncode, stdout or "", stderr or "", True


def normalize(text):
    # CPH-style whitespace-insensitive comparison; keep token order meaningful.
    return text.replace("\r\n", "\n").strip().split()


def run_problem(window, src, problem):
    global _running
    try:
        compile_cmd, run_cmd = language_command(src)
    except Exception as e:
        sublime.set_timeout(lambda: show(window, "配置错误: " + str(e) + "\n"), 0)
        return
    report = []
    try:
        if compile_cmd:
            report.append("编译: " + " ".join(compile_cmd) + "\n")
            try:
                code, compile_out, compile_err, expired = execute_process(compile_cmd, os.path.dirname(src),
                    timeout=max(1, settings().get("compilation_timeout_ms", 10000) / 1000))
            except FileNotFoundError:
                raise RuntimeError("找不到编译器: " + compile_cmd[0])
            if expired:
                report.append("CE  编译超时\n")
                sublime.set_timeout(lambda: show(window, "".join(report)), 0)
                return
            if code:
                report.append("CE  编译失败\n" + compile_out + compile_err)
                sublime.set_timeout(lambda: show(window, "".join(report)), 0)
                return
        active = [t for t in problem["tests"] if not t.get("disabled")]
        if not active:
            report.append("没有启用的测试样例。使用“Codes to CPH: 添加测试样例”。\n")
        for i, test in enumerate(active, 1):
            if _running is None:
                report.append("已停止。\n")
                break
            name = test.get("name") or "样例 " + str(i)
            limit = problem.get("time_limit_ms", 2000) / 1000.0
            try:
                started = time.perf_counter()
                code, output, stderr, expired = execute_process(run_cmd, os.path.dirname(src),
                    input_text=test.get("input", ""), timeout=limit)
                elapsed = (time.perf_counter() - started) * 1000
                if expired:
                    verdict = "TLE"
                elif code != 0:
                    verdict = "RE"
                elif settings().get("output_limit_multiplier", 8) and len(output) > max(1, len(test.get("output", ""))) * settings().get("output_limit_multiplier", 8):
                    verdict = "OLE"
                elif normalize(output) == normalize(test.get("output", "")):
                    verdict = "AC"
                else:
                    verdict = "WA"
                report.append("[{0}] {1}  {2:.0f} ms\n".format(verdict, name, elapsed))
                if verdict != "AC":
                    report.append("  输入:\n" + test.get("input", "") + "\n"
                                  "  期望:\n" + test.get("output", "") + "\n"
                                  "  实际:\n" + output + "\n")
                    if stderr:
                        report.append("  stderr: " + stderr + "\n")
            except Exception as e:
                report.append("[SE] {0}  {1}\n".format(name, str(e)))
        sublime.set_timeout(lambda: show(window, "".join(report)), 0)
    except Exception as e:
        report.append("系统错误: " + str(e) + "\n" + traceback.format_exc())
        sublime.set_timeout(lambda: show(window, "".join(report)), 0)
    finally:
        _running = None


class CodesToCphCreateProblemCommand(sublime_plugin.WindowCommand):
    def run(self):
        src = source_file(self.window)
        if src:
            save_problem(src, default_problem(src))
            sublime.status_message("Codes to CPH: 已创建题目数据")


class CodesToCphAddTestcaseCommand(sublime_plugin.WindowCommand):
    def run(self):
        self.src = source_file(self.window)
        if self.src:
            self.window.show_input_panel("样例名称", "", self.name_done, None, None)
    def name_done(self, name):
        self.name = name or "样例"
        self.window.show_input_panel("输入（用 \\n 表示换行）", "", self.input_done, None, None)
    def input_done(self, value):
        self.input = value.replace("\\n", "\n")
        self.window.show_input_panel("期望输出（用 \\n 表示换行）", "", self.output_done, None, None)
    def output_done(self, value):
        problem = load_problem(self.src)
        problem["tests"].append({"name": self.name, "input": self.input, "output": value.replace("\\n", "\n"), "disabled": False})
        save_problem(self.src, problem)
        sublime.status_message("Codes to CPH: 已添加测试样例")


class CodesToCphRunAllTestcasesCommand(sublime_plugin.WindowCommand):
    def run(self):
        global _running
        src = source_file(self.window)
        if src and _running is None:
            _running = True
            threading.Thread(target=run_problem, args=(self.window, src, load_problem(src)), daemon=True).start()
        elif _running is not None:
            sublime.status_message("Codes to CPH: 正在运行")


class CodesToCphStopTestcasesCommand(sublime_plugin.WindowCommand):
    def run(self):
        global _running
        _running = None
        sublime.status_message("Codes to CPH: 将在当前样例结束后停止")


class CodesToCphOpenProblemDataCommand(sublime_plugin.WindowCommand):
    def run(self):
        src = source_file(self.window)
        if src:
            self.window.open_file(data_path(src))


class CodesToCphImportPendingCompanionProblemCommand(sublime_plugin.WindowCommand):
    def run(self):
        try:
            payload = _pending_companion.get_nowait()
        except queue.Empty:
            sublime.status_message("Codes to CPH: 没有待导入的 Competitive Companion 题目")
            return
        import_companion_payload(payload)


class CodesToCphStartCompetitiveCompanionCommand(sublime_plugin.WindowCommand):
    def run(self):
        start_companion_server()
        if _server:
            sublime.status_message("Codes to CPH: Competitive Companion 接收服务正在运行")
        else:
            sublime.error_message("Codes to CPH: 无法启动接收服务；端口可能已被占用。")


class CodesToCphDiagnosticsCommand(sublime_plugin.WindowCommand):
    def run(self):
        host = settings().get("competitive_companion_host", "127.0.0.1")
        port = settings().get("competitive_companion_port", 27121)
        state = "运行中" if _server else "未运行"
        show(self.window, "Codes to CPH 状态\nCompetitive Companion: %s\n地址: http://%s:%s\n" % (state, host, port))


class CodesToCphLoadTestcasesFromFolderCommand(sublime_plugin.WindowCommand):
    def run(self):
        self.src = source_file(self.window)
        if self.src:
            self.window.show_input_panel("样例文件夹路径", os.path.dirname(self.src), self.done, None, None)
    def done(self, folder):
        try:
            p = load_problem(self.src); found = 0
            for filename in sorted(os.listdir(folder)):
                stem, ext = os.path.splitext(filename)
                if ext.lower() not in (".in", ".input", ".txt"): continue
                answer = next((os.path.join(folder, stem + x) for x in (".ans", ".out", ".output") if os.path.isfile(os.path.join(folder, stem + x))), None)
                if answer:
                    with open(os.path.join(folder, filename), encoding="utf-8") as f: inp = f.read()
                    with open(answer, encoding="utf-8") as f: out = f.read()
                    p["tests"].append({"name": stem, "input": inp, "output": out, "disabled": False}); found += 1
            save_problem(self.src, p); sublime.status_message("Codes to CPH: 已导入 %d 个样例" % found)
        except Exception as e: sublime.error_message("Codes to CPH: 导入失败: " + str(e))


class CodesToCphEventListener(sublime_plugin.EventListener):
    def on_post_save_async(self, view):
        if settings().get("run_on_save", False) and view.file_name():
            sublime.set_timeout(lambda: view.window().run_command("codes_to_cph_run_all_testcases"), 0)


# Some older Sublime releases do not consistently invoke plugin_loaded() when a
# .sublime-package is replaced while the editor is already open.  Schedule a
# second, idempotent startup after command classes have been registered.
sublime.set_timeout(start_companion_server, 1000)
