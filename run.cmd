@echo off
rem Starts the local speech server and opens the page. Close this window to stop it.
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo First run: installing the speech packages ...
  py -3.10 -m venv --system-site-packages .venv || goto :fail
  .venv\Scripts\python -m pip install --disable-pip-version-check -q faster-whisper || goto :fail
)
.venv\Scripts\python server.py --open %*
if errorlevel 1 pause
goto :eof
:fail
echo Setup failed. See README.md.
pause
