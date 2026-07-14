@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

title Gitee PR 自动审查服务

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 node，请先安装 Node.js 20 或更高版本: https://nodejs.org/
    pause
    exit /b 1
)

where git >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 git，请先安装 Git for Windows: https://git-scm.com/
    pause
    exit /b 1
)

where claude >nul 2>nul
if errorlevel 1 (
    echo [警告] 未找到 claude CLI，正式审查（dryRun=false）将会失败。
    echo         安装: npm install -g @anthropic-ai/claude-code
    echo.
)

if not exist config.json (
    copy config.example.json config.json >nul
    echo [首次运行] 已生成 config.json，请在打开的记事本中：
    echo   1. 将 webhookPassword 改为你在 Gitee webhook 里设置的密码
    echo   2. 联调阶段保持 dryRun 为 true，正式启用改为 false
    echo 保存后重新双击本脚本。
    notepad config.json
    exit /b 0
)

:run
echo ================================================
echo   Gitee PR 自动审查服务  端口 46657
echo   停止服务: Ctrl+C 或直接关闭本窗口
echo ================================================
node src\index.js

echo.
echo [提示] 服务已退出。若为异常退出，5 秒后自动重启（关闭窗口可取消）...
timeout /t 5 >nul
goto run
