@echo off
rem Local Netlify emulation of the hosted app (static dist + API function + Blobs sandbox).
cd /d "%~dp0.."
call "%APPDATA%\npm\netlify.cmd" dev --offline --dir dist --functions netlify/functions --port 8888 --no-open
