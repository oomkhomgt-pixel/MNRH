@echo off
rem สำรองโฟลเดอร์ข้อมูลไปที่เก็บสำรอง เป็นโฟลเดอร์แยกตามวัน เก็บ 30 วัน — ข้อมูลเข้ารหัสอยู่แล้ว (tokens.json เก็บแค่ค่าแฮช)
rem ไม่ใช้ /MIR: ถ้าโฟลเดอร์ข้อมูลว่างหรือถูกลบผิด สำเนาที่มีอยู่ต้องไม่ถูกล้างตาม
rem แก้ปลายทางให้เป็นที่เก็บของภาควิชา เช่น NAS หรือไดรฟ์แยก · Task Scheduler เรียกทุกวัน (WINDOWS.md ขั้นที่ 8)
set SRC=C:\mnrh\data
set DEST=\\NAS-ORTHO\backup\mnrh-portfolio
if not exist "%SRC%\dataset.json" (
  echo %date% %time% ไม่พบ dataset.json - ไม่สำรองรอบนี้ >> "C:\mnrh\logs\backup.log"
  exit /b 1
)
for /f %%d in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set DAY=%%d
robocopy "%SRC%" "%DEST%\%DAY%" /E /R:2 /W:10 /NP /LOG+:"C:\mnrh\logs\backup.log"
if %ERRORLEVEL% GEQ 8 exit /b 1
powershell -NoProfile -Command "Get-ChildItem -Directory '%DEST%' | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' -and $_.CreationTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Recurse -Force"
exit /b 0
