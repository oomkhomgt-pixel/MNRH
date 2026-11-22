@echo off
rem เริ่มเซิร์ฟเวอร์ซิงก์ของแฟ้มสะสมงาน และเริ่มใหม่เองถ้าหยุด — Task Scheduler เรียกไฟล์นี้ตอนเปิดเครื่อง (WINDOWS.md ขั้นที่ 6)
set DATA_DIR=C:\mnrh\data
set PORT=8090
set HOST=127.0.0.1
set KEEP_VERSIONS=30
set MAX_MB=15
:loop
"C:\Program Files\nodejs\node.exe" "C:\mnrh\sync\portfolio-server.js" >> "C:\mnrh\logs\sync.log" 2>&1
timeout /t 5 /nobreak >nul
goto loop
