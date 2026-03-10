const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn, spawnSync } = require("child_process");
const initSqlJs = require("sql.js");
const XLSX = require("xlsx");

let mainWindow;
let SQL;
let db;
let dbFilePath;
let monitorConfigPath;
let monitorConfig;
let scaleReaderProc = null;
let scaleReaderStdoutBuffer = "";
let scaleReaderDataBuffer = "";
let scaleReaderHexBuffer = "";
let scaleReaderConfigKey = "";
let scaleReaderRestartTimer = null;
let scaleReaderRestartEnabled = true;
let scaleRealtimeState = "idle";
let scaleRealtimeError = "";
let scaleRealtimeRaw = "";
let scaleRealtimeWeightGram = null;
let scaleRealtimeUpdatedAt = "";
let scaleRealtimeStable = null;
let scaleRealtimeWeightType = "";
let scaleTestProc = null;
let scaleTestStdoutBuffer = "";
let scaleTestDataBuffer = "";
let scaleTestHexBuffer = "";
let scaleTestShouldResumeReader = false;
let scaleTestStopRequested = false;
let scaleTestProbe = null;
let scaleTestConfig = null;
let scaleTestState = {
  running: false,
  status: "idle",
  error: "",
  raw: "",
  source: "ascii",
  weightGram: null,
  stable: null,
  weightType: "unknown",
  updatedAt: "",
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  batch_no TEXT NOT NULL,
  product_name TEXT NOT NULL,
  production_date TEXT,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const MATERIAL_NAMES = ["金银花", "连翘", "薄荷", "荆芥", "淡豆豉", "牛蒡子(炒)", "桔梗", "淡竹叶", "甘草"];
const DISPLAY_MATERIAL_NAMES = ["金银花", "连翘", "薄荷", "荆芥", "淡豆豉", "牛蒡子（炒）", "桔梗", "淡竹叶", "甘草"];
const DEFAULT_MONITOR_CONFIG = Object.freeze({
  phFolder: "",
  weightFolder: "",
  weightSource: "excel",
  scalePort: "",
  scaleBaudRate: 9600,
  scaleDataBits: 8,
  scaleStopBits: 1,
  scaleParity: "None",
  scaleSendMode: "continuous",
  scaleRequestCommand: "",
  scaleRequestIntervalMs: 300,
  doseHistoryFile: "",
  llmBaseUrl: "",
  llmApiKey: "",
  llmModel: "",
});
const MATERIAL_ALIAS_MAP = {
  金银花: ["金银花"],
  连翘: ["连翘"],
  薄荷: ["薄荷"],
  荆芥: ["荆芥"],
  淡豆豉: ["淡豆豉"],
  "牛蒡子（炒）": ["牛蒡子(炒)", "牛蒡子（炒）", "牛蒡子炒"],
  桔梗: ["桔梗"],
  淡竹叶: ["淡竹叶"],
  甘草: ["甘草"],
};

async function initDb() {
  const wasmPath = path.dirname(require.resolve("sql.js/dist/sql-wasm.wasm"));
  SQL = await initSqlJs({
    locateFile: (file) => path.join(wasmPath, file),
  });

  dbFilePath = path.join(app.getPath("userData"), "tcm_experiments.sqlite");

  if (fs.existsSync(dbFilePath)) {
    db = new SQL.Database(fs.readFileSync(dbFilePath));
  } else {
    db = new SQL.Database();
  }

  db.run(SCHEMA_SQL);
  persistDb();
}

function persistDb() {
  const data = db.export();
  fs.writeFileSync(dbFilePath, Buffer.from(data));
}

function queryRows(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function upsertExperiment(payload) {
  const now = new Date().toISOString();
  const id = payload.id || crypto.randomUUID();
  const exists = queryRows("SELECT id, created_at FROM experiments WHERE id = ?", [id]);
  const createdAt = exists.length > 0 ? exists[0].created_at : now;

  db.run(
    `INSERT OR REPLACE INTO experiments
      (id, batch_no, product_name, production_date, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      payload.batchNo,
      payload.productName,
      payload.productionDate || "",
      JSON.stringify({ ...payload, id }),
      createdAt,
      now,
    ],
  );
  persistDb();
  return id;
}

function normalizeMonitorConfig(value = {}) {
  const toNum = (input, fallback) => {
    const num = Number(input);
    return Number.isFinite(num) ? num : fallback;
  };

  const rawParity = String(value.scaleParity || "None").trim();
  const scaleParity = ["None", "Odd", "Even", "Mark", "Space"].includes(rawParity)
    ? rawParity
    : "None";
  const weightSource = String(value.weightSource || "excel").trim().toLowerCase() === "rs232"
    ? "rs232"
    : "excel";
  const scaleSendMode = String(value.scaleSendMode || "continuous").trim().toLowerCase() === "request"
    ? "request"
    : "continuous";

  return {
    phFolder: typeof value.phFolder === "string" ? value.phFolder : "",
    weightFolder: typeof value.weightFolder === "string" ? value.weightFolder : "",
    weightSource,
    scalePort: normalizeScalePortName(typeof value.scalePort === "string" ? value.scalePort : ""),
    scaleBaudRate: Math.max(300, Math.round(toNum(value.scaleBaudRate, 9600))),
    scaleDataBits: [5, 6, 7, 8].includes(Math.round(toNum(value.scaleDataBits, 8)))
      ? Math.round(toNum(value.scaleDataBits, 8))
      : 8,
    scaleStopBits: [1, 2].includes(Math.round(toNum(value.scaleStopBits, 1)))
      ? Math.round(toNum(value.scaleStopBits, 1))
      : 1,
    scaleParity,
    scaleSendMode,
    scaleRequestCommand: typeof value.scaleRequestCommand === "string" ? value.scaleRequestCommand : "",
    scaleRequestIntervalMs: Math.max(100, Math.round(toNum(value.scaleRequestIntervalMs, 300))),
    doseHistoryFile: typeof value.doseHistoryFile === "string" ? value.doseHistoryFile : "",
    llmBaseUrl: typeof value.llmBaseUrl === "string" ? value.llmBaseUrl : "",
    llmApiKey: typeof value.llmApiKey === "string" ? value.llmApiKey : "",
    llmModel: typeof value.llmModel === "string" ? value.llmModel : "",
  };
}

function normalizeScalePortName(input) {
  const text = String(input || "").trim();
  if (!text) {
    return "";
  }
  const match = text.match(/COM\d+/i);
  return match ? match[0].toUpperCase() : text.toUpperCase();
}

function loadMonitorConfig() {
  monitorConfigPath = path.join(app.getPath("userData"), "monitor-config.json");
  if (!fs.existsSync(monitorConfigPath)) {
    monitorConfig = { ...DEFAULT_MONITOR_CONFIG };
    fs.writeFileSync(monitorConfigPath, JSON.stringify(monitorConfig, null, 2));
    return;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(monitorConfigPath, "utf-8"));
    monitorConfig = normalizeMonitorConfig(parsed);
  } catch {
    monitorConfig = { ...DEFAULT_MONITOR_CONFIG };
  }
}

function persistMonitorConfig() {
  if (!monitorConfigPath) {
    return;
  }
  fs.writeFileSync(monitorConfigPath, JSON.stringify(monitorConfig, null, 2));
}

function setScaleReaderRestartEnabled(enabled) {
  scaleReaderRestartEnabled = Boolean(enabled);
  if (!scaleReaderRestartEnabled && scaleReaderRestartTimer) {
    clearTimeout(scaleReaderRestartTimer);
    scaleReaderRestartTimer = null;
  }
}

function resetScaleTestState() {
  scaleTestStdoutBuffer = "";
  scaleTestDataBuffer = "";
  scaleTestHexBuffer = "";
  scaleTestProbe = null;
  scaleTestConfig = null;
  scaleTestState = {
    running: false,
    status: "idle",
    error: "",
    raw: "",
    source: "ascii",
    weightGram: null,
    stable: null,
    weightType: "unknown",
    updatedAt: "",
  };
}

async function suspendMainScaleReaderForTest() {
  const shouldResume = Boolean(scaleReaderProc) && monitorConfig?.weightSource === "rs232";
  if (shouldResume) {
    setScaleReaderRestartEnabled(false);
    stopScaleReader("");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return shouldResume;
}

function resumeMainScaleReaderAfterTest(shouldResume) {
  if (!shouldResume) {
    return;
  }
  setScaleReaderRestartEnabled(true);
  startScaleReader();
}

function getScaleReaderConfig() {
  return {
    port: normalizeScalePortName(monitorConfig?.scalePort || ""),
    baudRate: Number(monitorConfig?.scaleBaudRate || 9600),
    dataBits: Number(monitorConfig?.scaleDataBits || 8),
    stopBits: Number(monitorConfig?.scaleStopBits || 1),
    parity: String(monitorConfig?.scaleParity || "None"),
    sendMode: String(monitorConfig?.scaleSendMode || "continuous"),
    requestCommand: String(monitorConfig?.scaleRequestCommand || ""),
    requestIntervalMs: Number(monitorConfig?.scaleRequestIntervalMs || 300),
  };
}

function encodeScaleScriptConfig(cfg) {
  return Buffer.from(JSON.stringify({
    port: normalizeScalePortName(cfg?.port || ""),
    baudRate: Number(cfg?.baudRate || 9600),
    dataBits: Number(cfg?.dataBits || 8),
    stopBits: Number(cfg?.stopBits || 1),
    parity: String(cfg?.parity || "None"),
    sendMode: String(cfg?.sendMode || "continuous"),
    requestCommand: String(cfg?.requestCommand || ""),
    requestIntervalMs: Number(cfg?.requestIntervalMs || 300),
  }), "utf8").toString("base64");
}

function buildScaleReaderScript(cfg) {
  const cfgBase64 = encodeScaleScriptConfig(cfg);
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$InformationPreference = 'SilentlyContinue'
$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$cfgJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${cfgBase64}'))
$cfg = $cfgJson | ConvertFrom-Json
$portName = [string]$cfg.port
if ([string]::IsNullOrWhiteSpace($portName)) {
  EmitError 'validate' '未填写串口号'
  exit 1
}
$portName = $portName.Trim().ToUpper()
$m = [regex]::Match($portName, 'COM\d+', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
if ($m.Success) {
  $portName = $m.Value.ToUpper()
}
$sendMode = [string]$cfg.sendMode
$requestCommand = [string]$cfg.requestCommand
$requestIntervalMs = [int]$cfg.requestIntervalMs
if ($requestIntervalMs -lt 100) { $requestIntervalMs = 300 }

$sig = @'
using System;
using System.Runtime.InteropServices;

public static class NativeSerial {
  [StructLayout(LayoutKind.Sequential)]
  public struct COMSTAT {
    public uint Flags;
    public uint cbInQue;
    public uint cbOutQue;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateFile(
    string lpFileName,
    uint dwDesiredAccess,
    uint dwShareMode,
    IntPtr lpSecurityAttributes,
    uint dwCreationDisposition,
    uint dwFlagsAndAttributes,
    IntPtr hTemplateFile
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool ReadFile(
    IntPtr hFile,
    byte[] lpBuffer,
    uint nNumberOfBytesToRead,
    out uint lpNumberOfBytesRead,
    IntPtr lpOverlapped
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool WriteFile(
    IntPtr hFile,
    byte[] lpBuffer,
    uint nNumberOfBytesToWrite,
    out uint lpNumberOfBytesWritten,
    IntPtr lpOverlapped
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool ClearCommError(
    IntPtr hFile,
    out uint lpErrors,
    out COMSTAT lpStat
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool PurgeComm(
    IntPtr hFile,
    uint dwFlags
  );
}
'@
Add-Type -TypeDefinition $sig

function EmitObj($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
}

function Get-Win32Message([int]$code) {
  if ($code -le 0) {
    return 'Unknown error'
  }
  return ([System.ComponentModel.Win32Exception]::new($code)).Message
}

function EmitError([string]$stage, [string]$msg, [int]$code = 0) {
  $obj = [ordered]@{
    type = 'error'
    stage = $stage
    error = $msg
    code = $code
  }
  EmitObj $obj
}

function Convert-CommandToBytes([string]$cmd) {
  if ([string]::IsNullOrWhiteSpace($cmd)) {
    return $null
  }
  if ($cmd.StartsWith('HEX:', [System.StringComparison]::OrdinalIgnoreCase)) {
    $hex = $cmd.Substring(4) -replace '[^0-9A-Fa-f]', ''
    if ($hex.Length -lt 2 -or ($hex.Length % 2) -ne 0) {
      return $null
    }
    $bytes = New-Object byte[] ($hex.Length / 2)
    for ($i = 0; $i -lt $bytes.Length; $i++) {
      $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
    }
    return $bytes
  }
  $textCmd = $cmd.Replace('\\r', [string][char]13).Replace('\\n', [string][char]10)
  return [System.Text.Encoding]::ASCII.GetBytes($textCmd)
}

function Send-Request([IntPtr]$handle, [string]$cmd) {
  try {
    $bytes = Convert-CommandToBytes $cmd
    if ($null -eq $bytes -or $bytes.Length -le 0) {
      return
    }
    $written = [uint32]0
    $ok = [NativeSerial]::WriteFile($handle, $bytes, [uint32]$bytes.Length, [ref]$written, [IntPtr]::Zero)
    if (-not $ok) {
      $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
      EmitError 'write' (Get-Win32Message $err) $err
      return
    }
    if ($written -lt $bytes.Length) {
      EmitError 'write' '串口请求指令未完整写入设备。'
    }
  } catch {
    EmitError 'write' $_.Exception.Message
  }
}

$handle = [IntPtr]::Zero
$closed = $false
function Close-ScaleHandle() {
  if ($closed) { return }
  if ($handle -eq [IntPtr]::Zero -or $handle -eq [IntPtr](-1)) {
    $closed = $true
    return
  }
  try {
    [NativeSerial]::CloseHandle($handle) | Out-Null
  } catch {}
  $closed = $true
}

try {
  $fullPortName = '\\\\.\\' + $portName
  $access = [uint32]3221225472
  $handle = [NativeSerial]::CreateFile(
    $fullPortName,
    $access,
    [uint32]0,
    [IntPtr]::Zero,
    [uint32]3,
    [uint32]0,
    [IntPtr]::Zero
  )
  if ($handle -eq [IntPtr](-1)) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    EmitError 'createfile' (Get-Win32Message $err) $err
    exit 1
  }

  try {
    [NativeSerial]::PurgeComm($handle, [uint32](0x0008 -bor 0x0004)) | Out-Null
  } catch {}

  EmitObj ([ordered]@{ type = 'state'; state = 'open'; readMode = 'raw-handle' })

  $lastSent = [DateTime]::MinValue
  while ($true) {
    $errors = [uint32]0
    $stat = New-Object NativeSerial+COMSTAT
    $statusOk = [NativeSerial]::ClearCommError($handle, [ref]$errors, [ref]$stat)
    if (-not $statusOk) {
      $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
      EmitError 'clearcommerror' (Get-Win32Message $err) $err
      break
    }

    $bytesToRead = [int]$stat.cbInQue
    if ($bytesToRead -gt 0) {
      $readSize = [Math]::Min($bytesToRead, 4096)
      $bytes = New-Object byte[] $readSize
      $readCount = [uint32]0
      $readOk = [NativeSerial]::ReadFile($handle, $bytes, [uint32]$readSize, [ref]$readCount, [IntPtr]::Zero)
      if (-not $readOk) {
        $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        EmitError 'readfile' (Get-Win32Message $err) $err
        break
      }

      if ($readCount -gt 0) {
        $ascii = [System.Text.Encoding]::ASCII.GetString($bytes, 0, [int]$readCount)
        if ($readCount -eq $bytes.Length) {
          $emitBytes = $bytes
        } else {
          $emitBytes = $bytes[0..([int]$readCount - 1)]
        }
        $hex = -join ($emitBytes | ForEach-Object { $_.ToString('X2') })
        EmitObj ([ordered]@{ type = 'raw'; data = $ascii; hex = $hex })
      }
    }

    if ($sendMode -eq 'request') {
      $now = [DateTime]::UtcNow
      $elapsed = ($now - $lastSent).TotalMilliseconds
      if ($elapsed -ge $requestIntervalMs) {
        Send-Request $handle $requestCommand
        $lastSent = [DateTime]::UtcNow
      }
    }
    Start-Sleep -Milliseconds 50
  }
} catch {
  EmitError 'runtime' $_.Exception.Message
} finally {
  Close-ScaleHandle
}
`;
}

function buildScaleReadTestScript(cfg) {
  const cfgBase64 = encodeScaleScriptConfig(cfg);
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$InformationPreference = 'SilentlyContinue'
$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$cfgJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${cfgBase64}'))
$cfg = $cfgJson | ConvertFrom-Json
$portName = [string]$cfg.port
if ([string]::IsNullOrWhiteSpace($portName)) {
  [Console]::Out.WriteLine((@{ success = $false; stage = 'validate'; error = '未填写串口号' } | ConvertTo-Json -Compress))
  exit 1
}
$portName = $portName.Trim().ToUpper()
$m = [regex]::Match($portName, 'COM\d+', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
if ($m.Success) {
  $portName = $m.Value.ToUpper()
}
$sendMode = [string]$cfg.sendMode
$requestCommand = [string]$cfg.requestCommand
$requestIntervalMs = [int]$cfg.requestIntervalMs
if ($requestIntervalMs -lt 100) { $requestIntervalMs = 300 }

$sig = @'
using System;
using System.Runtime.InteropServices;
public static class NativeSerialTest {
  [StructLayout(LayoutKind.Sequential)]
  public struct COMSTAT {
    public uint Flags;
    public uint cbInQue;
    public uint cbOutQue;
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateFile(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool ReadFile(IntPtr hFile, byte[] lpBuffer, uint nNumberOfBytesToRead, out uint lpNumberOfBytesRead, IntPtr lpOverlapped);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool WriteFile(IntPtr hFile, byte[] lpBuffer, uint nNumberOfBytesToWrite, out uint lpNumberOfBytesWritten, IntPtr lpOverlapped);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool ClearCommError(IntPtr hFile, out uint lpErrors, out COMSTAT lpStat);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool PurgeComm(IntPtr hFile, uint dwFlags);
}
'@
Add-Type -TypeDefinition $sig

function Get-Win32Message([int]$code) {
  if ($code -le 0) { return 'Unknown error' }
  return ([System.ComponentModel.Win32Exception]::new($code)).Message
}

function EmitResult($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
}

function Convert-CommandToBytes([string]$cmd) {
  if ([string]::IsNullOrWhiteSpace($cmd)) { return $null }
  if ($cmd.StartsWith('HEX:', [System.StringComparison]::OrdinalIgnoreCase)) {
    $hex = $cmd.Substring(4) -replace '[^0-9A-Fa-f]', ''
    if ($hex.Length -lt 2 -or ($hex.Length % 2) -ne 0) { return $null }
    $bytes = New-Object byte[] ($hex.Length / 2)
    for ($i = 0; $i -lt $bytes.Length; $i++) {
      $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
    }
    return $bytes
  }
  $textCmd = $cmd.Replace('\\r', [string][char]13).Replace('\\n', [string][char]10)
  return [System.Text.Encoding]::ASCII.GetBytes($textCmd)
}

function Send-Request([IntPtr]$handle, [string]$cmd) {
  $bytes = Convert-CommandToBytes $cmd
  if ($null -eq $bytes -or $bytes.Length -le 0) { return $null }
  $written = [uint32]0
  $ok = [NativeSerialTest]::WriteFile($handle, $bytes, [uint32]$bytes.Length, [ref]$written, [IntPtr]::Zero)
  if (-not $ok) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    return @{ success = $false; stage = 'write'; error = (Get-Win32Message $err); code = $err }
  }
  if ($written -lt $bytes.Length) {
    return @{ success = $false; stage = 'write'; error = '串口请求指令未完整写入设备。'; code = 0 }
  }
  return $null
}

$handle = [IntPtr]::Zero
try {
  $fullPortName = '\\\\.\\' + $portName
  $access = [uint32]3221225472
  $handle = [NativeSerialTest]::CreateFile($fullPortName, $access, [uint32]0, [IntPtr]::Zero, [uint32]3, [uint32]0, [IntPtr]::Zero)
  if ($handle -eq [IntPtr](-1)) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    EmitResult @{ success = $false; stage = 'createfile'; error = (Get-Win32Message $err); code = $err; port = $portName; fullPortName = $fullPortName }
    exit 1
  }

  try { [NativeSerialTest]::PurgeComm($handle, [uint32](0x0008 -bor 0x0004)) | Out-Null } catch {}

  $lastSent = [DateTime]::MinValue
  $deadline = [DateTime]::UtcNow.AddSeconds(5)
  while ([DateTime]::UtcNow -lt $deadline) {
    $errors = [uint32]0
    $stat = New-Object NativeSerialTest+COMSTAT
    $statusOk = [NativeSerialTest]::ClearCommError($handle, [ref]$errors, [ref]$stat)
    if (-not $statusOk) {
      $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
      EmitResult @{ success = $false; stage = 'clearcommerror'; error = (Get-Win32Message $err); code = $err; port = $portName }
      exit 1
    }

    if ($sendMode -eq 'request') {
      $now = [DateTime]::UtcNow
      $elapsed = ($now - $lastSent).TotalMilliseconds
      if ($elapsed -ge $requestIntervalMs) {
        $sendErr = Send-Request $handle $requestCommand
        if ($null -ne $sendErr) {
          EmitResult $sendErr
          exit 1
        }
        $lastSent = [DateTime]::UtcNow
      }
    }

    $bytesToRead = [int]$stat.cbInQue
    if ($bytesToRead -gt 0) {
      $readSize = [Math]::Min($bytesToRead, 4096)
      $bytes = New-Object byte[] $readSize
      $readCount = [uint32]0
      $readOk = [NativeSerialTest]::ReadFile($handle, $bytes, [uint32]$readSize, [ref]$readCount, [IntPtr]::Zero)
      if (-not $readOk) {
        $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
        EmitResult @{ success = $false; stage = 'readfile'; error = (Get-Win32Message $err); code = $err; port = $portName }
        exit 1
      }
      if ($readCount -gt 0) {
        $ascii = [System.Text.Encoding]::ASCII.GetString($bytes, 0, [int]$readCount)
        if ($readCount -eq $bytes.Length) {
          $emitBytes = $bytes
        } else {
          $emitBytes = $bytes[0..([int]$readCount - 1)]
        }
        $hex = -join ($emitBytes | ForEach-Object { $_.ToString('X2') })
        EmitResult @{ success = $true; ascii = $ascii; hex = $hex; port = $portName }
        exit 0
      }
    }
    Start-Sleep -Milliseconds 50
  }

  EmitResult @{ success = $false; stage = 'timeout'; error = '测试超时（5秒内未读取到重量数据）'; code = 0; port = $portName }
  exit 1
} catch {
  EmitResult @{ success = $false; stage = 'runtime'; error = $_.Exception.Message; code = 0; port = $portName }
  exit 1
} finally {
  if ($handle -ne [IntPtr]::Zero -and $handle -ne [IntPtr](-1)) {
    try { [NativeSerialTest]::CloseHandle($handle) | Out-Null } catch {}
  }
}
`;
}

function sanitizePowerShellStderr(text) {
  const raw = String(text || "").trim();
  if (!raw) {
    return "";
  }
  if (
    raw.startsWith("<Objs") ||
    raw.startsWith("#< CLIXML") ||
    raw.includes('S="progress"') ||
    raw.includes("progress")
  ) {
    return "";
  }
  return raw;
}

function normalizeScaleErrorMessage(text) {
  const raw = String(text || "").trim();
  if (!raw) {
    return "";
  }
  const message = raw.replace(/\s+/g, " ");
  const lower = message.toLowerCase();

  if (
    lower.includes("specified options are not supported by this serial device") ||
    lower.includes("no serial port setting changed")
  ) {
    return "串口驱动拒绝当前参数写入，设备不支持这组串口配置或驱动状态异常。";
  }
  if (
    lower.includes("not functioning") ||
    message.includes("device attached to the system is not functioning")
  ) {
    return "串口设备工作异常，请检查电子秤电源/数据线/USB转串口驱动，并重新插拔后重试。";
  }
  if (
    lower.includes("access is denied") ||
    lower.includes("access to the port") ||
    lower.includes("permission") ||
    lower.includes("unauthorized") ||
    message.includes("拒绝访问") ||
    message.includes("占用")
  ) {
    return "串口被占用或无权限访问，请关闭其他串口工具后重试。";
  }
  if (
    lower.includes("cannot find") ||
    lower.includes("not found") ||
    lower.includes("no such file") ||
    message.includes("未找到") ||
    message.includes("不存在")
  ) {
    return "串口不存在，请确认串口号（如 COM5）和设备连接。";
  }
  if (lower.includes("timed out") || message.includes("超时")) {
    return "串口读取超时，请检查电子秤是否连续上传，或请求指令是否正确。";
  }
  if (
    lower.includes("open") ||
    lower.includes("i/o") ||
    lower.includes("device") ||
    message.includes("设备") ||
    message.includes("系统")
  ) {
    return "串口打开失败，请检查串口参数（波特率/数据位/停止位/校验位）与驱动状态。";
  }
  if (message.includes("�")) {
    return "串口通信失败（系统返回了不可读错误），请检查驱动、串口号与占用情况。";
  }
  return message;
}

function buildScaleErrorDiagnostic(rawText, cfg = null, phase = "runtime", probe = null) {
  const raw = String(rawText || "").trim();
  const normalizedMessage = normalizeScaleErrorMessage(raw || "串口读取失败");
  const lower = raw.toLowerCase();
  const hasModeUnsupportedProbe = probe?.createFileStatus === "ok" && probe?.modeSetStatus === "unsupported";
  const hasModeUnsupportedError =
    lower.includes("specified options are not supported by this serial device") ||
    lower.includes("no serial port setting changed");
  const hasOpenLayerFailure =
    lower.includes("not functioning") ||
    lower.includes("device attached to the system") ||
    lower.includes("setcommstate") ||
    lower.includes("serialport.open") ||
    lower.includes("open");

  let code = "UNKNOWN";
  let possibleReasons = ["串口返回了未识别错误，需结合原始异常进一步定位。"];
  let suggestions = [
    "确认串口号与设备一致（如 COM5）。",
    "确认设备管理器中该串口状态为正常。",
    "更换 USB 口后重试。",
  ];

  if (!cfg?.port) {
    code = "PORT_NOT_SET";
    possibleReasons = ["未配置串口号。"];
    suggestions = ["在设置中填写串口号（如 COM5）后再测试。"];
  } else if (probe?.modeSetStatus === "unavailable") {
    code = "PORT_UNAVAILABLE";
    possibleReasons = [
      "Windows 当前报告该串口暂不可用，常见于端口被其他进程占用或设备刚重连尚未稳定。",
      "如果应用后台已在采集该串口，测试前需要先释放该端口。",
    ];
    suggestions = [
      "关闭其他串口工具后重试。",
      "如果这是本应用正在实时采集的端口，先停止实时采集再测试。",
      "重新插拔设备并刷新串口号。",
    ];
  } else if (hasModeUnsupportedError || (hasModeUnsupportedProbe && hasOpenLayerFailure)) {
    code = "DCB_NOT_SUPPORTED";
    possibleReasons = [
      "系统能打开串口句柄，但驱动不支持把当前串口参数写入设备（DCB/串口选项设置失败）。",
      "这通常不是协议问题，而是 CH340 驱动与当前设备枚举状态不兼容。",
      "在原始句柄模式下会绕过这一步，但串口当前默认参数仍需与设备一致。",
    ];
    suggestions = [
      "优先使用原始句柄读取模式测试是否能直接读到数据。",
      "确认系统当前串口默认参数已是 9600/8/N/1。",
      "再考虑回退或更换 CH340 驱动版本。",
      "重新插拔设备并更换 USB 口，避免经由 Hub。",
      "如果条件允许，换 CP2102/FT232 转串口做对照。",
    ];
  } else if (lower.includes("not functioning") || lower.includes("device attached to the system")) {
    code = "DEVICE_NOT_FUNCTIONING";
    possibleReasons = [
      "串口可枚举但底层驱动栈在 Open 阶段失败。",
      "USB 转串口芯片与当前驱动版本兼容性问题（CH340 常见）。",
      "USB 供电或线材质量导致设备句柄不稳定。",
    ];
    suggestions = [
      "优先尝试回退/更换 CH340 驱动版本后重试。",
      "改用主板直连 USB2.0 端口，避免 Hub。",
      "更换 USB 转串口模块（如 CP2102/FT232）做对照测试。",
    ];
  } else if (
    lower.includes("access is denied") ||
    lower.includes("access to the port") ||
    lower.includes("permission") ||
    lower.includes("unauthorized") ||
    raw.includes("拒绝访问")
  ) {
    code = "PORT_ACCESS_DENIED";
    possibleReasons = ["串口被其他程序占用或当前进程权限不足。"];
    suggestions = [
      "关闭串口调试助手/PLC 工具/上位机软件后重试。",
      "确认没有其他实例同时打开该串口。",
    ];
  } else if (
    lower.includes("cannot find") ||
    lower.includes("not found") ||
    lower.includes("no such file") ||
    raw.includes("未找到") ||
    raw.includes("不存在")
  ) {
    code = "PORT_NOT_FOUND";
    possibleReasons = ["串口号错误或设备已断开重连导致端口号变化。"];
    suggestions = ["刷新串口列表并重新选择端口，或手工输入正确 COM 号。"];
  } else if (lower.includes("timed out") || raw.includes("超时")) {
    code = "READ_TIMEOUT";
    possibleReasons = [
      cfg?.sendMode === "request" ? "请求指令格式不匹配协议，秤未返回数据。" : "秤未开启连续上报模式（Co/St）。",
      "串口当前默认参数与设备不一致，导致已打开句柄但没有可解析数据。",
    ];
    suggestions = [
      cfg?.sendMode === "request"
        ? "核对请求指令（文本或 HEX）与秤协议一致。"
        : "将电子秤通讯模式切到 Co/St 连续发送。",
      "在系统串口属性里核对当前默认参数（常见 9600,8,N,1）。",
    ];
  } else if (lower.includes("open") || lower.includes("device") || raw.includes("系统")) {
    code = "OPEN_FAILED";
    possibleReasons = ["串口打开失败，通常是驱动层异常或参数不兼容。"];
    suggestions = ["核对串口参数并重新插拔设备后再测。"];
  } else if (raw.includes("�")) {
    code = "ENCODING_OR_SYSTEM_ERROR";
    possibleReasons = ["系统返回内容不可读，可能由编码或驱动异常导致。"];
    suggestions = ["重启应用后重试，并检查系统串口驱动状态。"];
  }

  return {
    code,
    normalizedMessage,
    rawMessage: raw,
    phase,
    probe,
    possibleReasons,
    suggestions,
    configSnapshot: {
      port: String(cfg?.port || ""),
      baudRate: Number(cfg?.baudRate || 0),
      dataBits: Number(cfg?.dataBits || 0),
      stopBits: Number(cfg?.stopBits || 0),
      parity: String(cfg?.parity || ""),
      sendMode: String(cfg?.sendMode || ""),
      hasRequestCommand: Boolean(String(cfg?.requestCommand || "").trim()),
      requestIntervalMs: Number(cfg?.requestIntervalMs || 0),
    },
  };
}

function stopScaleReader(reason = "") {
  if (scaleReaderRestartTimer) {
    clearTimeout(scaleReaderRestartTimer);
    scaleReaderRestartTimer = null;
  }
  if (scaleReaderProc) {
    try {
      scaleReaderProc.kill();
    } catch {}
    scaleReaderProc = null;
  }
  scaleReaderStdoutBuffer = "";
  scaleReaderDataBuffer = "";
  scaleReaderHexBuffer = "";
  scaleReaderConfigKey = "";
  if (reason) {
    scaleRealtimeState = "stopped";
    scaleRealtimeError = reason;
  } else {
    scaleRealtimeState = "stopped";
  }
}

function parseScaleFrame(frameText) {
  const raw = String(frameText || "").replace(/\0/g, "").trim();
  if (!raw) {
    return null;
  }

  let parsedText = raw;
  if (raw.endsWith("=")) {
    const core = raw.slice(0, -1).replace(/\s+/g, "");
    if (core) {
      parsedText = core.split("").reverse().join("");
    }
  }

  const status = {
    stability: /\bST\b/i.test(raw) ? "stable" : /\bUS\b/i.test(raw) ? "unstable" : "unknown",
    weightType: /\bGS\b/i.test(raw) ? "gross" : /\bNT\b/i.test(raw) ? "net" : "unknown",
    overflow: /\bOVV\b/i.test(raw),
  };

  if (status.overflow) {
    return { raw, status, valueGram: null };
  }

  const candidates = [];
  for (const match of parsedText.matchAll(/[+-]?\s*\d+(?:[.,]\d+)?/g)) {
    candidates.push(match[0]);
  }
  if (!candidates.length) {
    return null;
  }

  const numericText = candidates[candidates.length - 1].replace(/\s+/g, "").replace(",", ".");
  const value = Number(numericText);
  if (!Number.isFinite(value)) {
    return null;
  }

  const unitFactor = /\bkg\b/i.test(raw) || /\bkg\b/i.test(parsedText) ? 1000 : 1;
  const valueGram = Number((value * unitFactor).toFixed(3));

  return { raw, status, valueGram };
}

function calcModbusCrc(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      const lsb = crc & 1;
      crc >>= 1;
      if (lsb) {
        crc ^= 0xa001;
      }
    }
  }
  return crc & 0xffff;
}

function tryParseModbusWeight(hexText) {
  const cleanHex = String(hexText || "").replace(/[^0-9a-fA-F]/g, "");
  if (cleanHex.length < 18) {
    return null;
  }
  const bytes = [];
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes.push(Number.parseInt(cleanHex.slice(i, i + 2), 16));
  }

  for (let i = 0; i <= bytes.length - 9; i += 1) {
    if (bytes[i + 1] !== 0x03 || bytes[i + 2] !== 0x04) {
      continue;
    }
    const frame = bytes.slice(i, i + 9);
    const crcExpected = frame[7] | (frame[8] << 8);
    const crcActual = calcModbusCrc(frame.slice(0, 7));
    if (crcExpected !== crcActual) {
      continue;
    }
    const value =
      (frame[3] << 24) |
      (frame[4] << 16) |
      (frame[5] << 8) |
      frame[6];
    const unsignedValue = value >>> 0;
    return {
      valueGram: Number(unsignedValue.toFixed(3)),
      raw: frame.map((n) => n.toString(16).padStart(2, "0")).join(" ").toUpperCase(),
    };
  }

  return null;
}

function handleScaleReaderRawChunk(chunk) {
  scaleReaderDataBuffer += String(chunk || "");
  if (scaleReaderDataBuffer.length > 8192) {
    scaleReaderDataBuffer = scaleReaderDataBuffer.slice(-4096);
  }

  const lineParts = scaleReaderDataBuffer.split(/\r\n|\n|\r/);
  scaleReaderDataBuffer = lineParts.pop() || "";
  for (const line of lineParts) {
    const parsed = parseScaleFrame(line);
    if (!parsed) {
      continue;
    }
    scaleRealtimeRaw = parsed.raw;
    scaleRealtimeWeightType = parsed.status.weightType;
    scaleRealtimeStable = parsed.status.stability === "stable";
    if (parsed.valueGram != null) {
      scaleRealtimeWeightGram = parsed.valueGram;
      scaleRealtimeUpdatedAt = new Date().toISOString();
    }
  }

  let idx = scaleReaderDataBuffer.indexOf("=");
  while (idx >= 0) {
    const segment = scaleReaderDataBuffer.slice(0, idx + 1);
    scaleReaderDataBuffer = scaleReaderDataBuffer.slice(idx + 1);
    const parsed = parseScaleFrame(segment);
    if (parsed) {
      scaleRealtimeRaw = parsed.raw;
      scaleRealtimeWeightType = parsed.status.weightType;
      scaleRealtimeStable = parsed.status.stability === "stable";
      if (parsed.valueGram != null) {
        scaleRealtimeWeightGram = parsed.valueGram;
        scaleRealtimeUpdatedAt = new Date().toISOString();
      }
    }
    idx = scaleReaderDataBuffer.indexOf("=");
  }
}

function handleScaleReaderHexChunk(hexChunk) {
  scaleReaderHexBuffer += String(hexChunk || "");
  if (scaleReaderHexBuffer.length > 8192) {
    scaleReaderHexBuffer = scaleReaderHexBuffer.slice(-4096);
  }
  const parsed = tryParseModbusWeight(scaleReaderHexBuffer);
  if (!parsed) {
    return;
  }
  scaleRealtimeRaw = parsed.raw;
  scaleRealtimeWeightType = "net";
  scaleRealtimeStable = true;
  scaleRealtimeWeightGram = parsed.valueGram;
  scaleRealtimeUpdatedAt = new Date().toISOString();
  scaleReaderHexBuffer = "";
}

function handleScaleReaderMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return;
  }
  if (msg.type === "state") {
    scaleRealtimeState = String(msg.state || "open");
    if (scaleRealtimeState === "open") {
      scaleRealtimeError = "";
    }
    return;
  }
  if (msg.type === "error") {
    scaleRealtimeState = "error";
    scaleRealtimeError = normalizeScaleErrorMessage(String(msg.error || "串口读取错误"));
    return;
  }
  if (msg.type === "raw") {
    scaleRealtimeState = "streaming";
    handleScaleReaderRawChunk(msg.data || "");
    handleScaleReaderHexChunk(msg.hex || "");
  }
}

function handleScaleReaderStdout(buffer) {
  scaleReaderStdoutBuffer += buffer.toString("utf8");
  const lines = scaleReaderStdoutBuffer.split(/\r?\n/);
  scaleReaderStdoutBuffer = lines.pop() || "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const msg = JSON.parse(trimmed);
      handleScaleReaderMessage(msg);
    } catch {
      scaleRealtimeState = "error";
      scaleRealtimeError = `串口输出解析失败: ${trimmed.slice(0, 80)}`;
    }
  }
}

function startScaleReader() {
  const cfg = getScaleReaderConfig();
  if (monitorConfig?.weightSource !== "rs232") {
    setScaleReaderRestartEnabled(false);
    stopScaleReader("当前重量来源为 Excel 文件");
    return;
  }
  if (!cfg.port) {
    setScaleReaderRestartEnabled(false);
    stopScaleReader("未配置串口号（如 COM3）");
    return;
  }

  const configKey = JSON.stringify(cfg);
  if (scaleReaderProc && scaleReaderConfigKey === configKey) {
    return;
  }
  setScaleReaderRestartEnabled(false);
  stopScaleReader("");
  setScaleReaderRestartEnabled(true);
  scaleReaderConfigKey = configKey;
  scaleRealtimeState = "connecting";
  scaleRealtimeError = "";

  const encodedScript = Buffer.from(buildScaleReaderScript(cfg), "utf16le").toString("base64");
  const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
    windowsHide: true,
  });
  scaleReaderProc = child;
  child.stdout.on("data", (chunk) => handleScaleReaderStdout(chunk));
  child.stderr.on("data", (chunk) => {
    const text = normalizeScaleErrorMessage(sanitizePowerShellStderr(chunk));
    if (text) {
      scaleRealtimeState = "error";
      scaleRealtimeError = text;
    }
  });
  child.on("exit", () => {
    scaleReaderProc = null;
    scaleReaderStdoutBuffer = "";
    scaleReaderDataBuffer = "";
    scaleReaderHexBuffer = "";
    if (monitorConfig?.weightSource === "rs232" && scaleReaderRestartEnabled) {
      scaleRealtimeState = "reconnecting";
      if (scaleReaderRestartTimer) {
        clearTimeout(scaleReaderRestartTimer);
      }
      scaleReaderRestartTimer = setTimeout(() => {
        scaleReaderRestartTimer = null;
        startScaleReader();
      }, 1500);
    }
  });
}

function listSerialPortsFromSystem() {
  const script = `
$ports = @()
try {
  $names = [System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object
  foreach ($n in $names) {
    $ports += [PSCustomObject]@{ DeviceID = $n; Name = $n }
  }
} catch {}
try {
  $wmi = Get-CimInstance Win32_SerialPort | Select-Object DeviceID,Name
  foreach ($p in $wmi) {
    if (-not $ports.DeviceID.Contains($p.DeviceID)) {
      $ports += $p
    }
  }
} catch {}
$ports | ConvertTo-Json -Compress
`;
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 4000,
  });
  if (result.error) {
    return [];
  }
  const stdout = String(result.stdout || "").trim();
  if (!stdout) {
    return [];
  }
  try {
    const parsed = JSON.parse(stdout);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr
      .map((item) => ({
        path: String(item.DeviceID || "").trim(),
        label: String(item.Name || item.DeviceID || "").trim(),
      }))
      .filter((item) => item.path);
  } catch {
    return [];
  }
}

function buildReaderCfgFromMonitorConfig(cfg) {
  return {
    port: normalizeScalePortName(cfg?.scalePort || ""),
    baudRate: Number(cfg?.scaleBaudRate || 9600),
    dataBits: Number(cfg?.scaleDataBits || 8),
    stopBits: Number(cfg?.scaleStopBits || 1),
    parity: String(cfg?.scaleParity || "None"),
    sendMode: String(cfg?.scaleSendMode || "continuous"),
    requestCommand: String(cfg?.scaleRequestCommand || ""),
    requestIntervalMs: Number(cfg?.scaleRequestIntervalMs || 300),
  };
}

function runCreateFileProbe(cfg) {
  const port = normalizeScalePortName(cfg?.port || "");
  if (!port) {
    return { createFileStatus: "skip", createFileOutput: "" };
  }
  const script = `$sig = @'
using System;
using System.Runtime.InteropServices;
public static class NativeSerialProbe {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sa, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool CloseHandle(IntPtr h);
}
'@; Add-Type -TypeDefinition $sig; $h = [NativeSerialProbe]::CreateFile('\\\\.\\${port}', [uint32]3221225472, [uint32]0, [IntPtr]::Zero, [uint32]3, [uint32]0, [IntPtr]::Zero); $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error(); if ($h -eq [IntPtr](-1)) { Write-Output ('CREATEFILE_FAIL:' + $err) } else { Write-Output ('CREATEFILE_OK:' + $err); [NativeSerialProbe]::CloseHandle($h) | Out-Null }`;
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 4000,
  });
  const output = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
  if (/CREATEFILE_OK/i.test(output)) {
    return { createFileStatus: "ok", createFileOutput: output };
  }
  if (/CREATEFILE_FAIL/i.test(output)) {
    return { createFileStatus: "fail", createFileOutput: output };
  }
  return { createFileStatus: "unknown", createFileOutput: output };
}

function runModeSetProbe(cfg) {
  const port = normalizeScalePortName(cfg?.port || "");
  if (!port) {
    return { modeSetStatus: "skip", modeSetOutput: "" };
  }
  const parityMap = {
    None: "n",
    Odd: "o",
    Even: "e",
    Mark: "m",
    Space: "s",
  };
  const command = `mode ${port} baud=${Number(cfg?.baudRate || 9600)} parity=${
    parityMap[String(cfg?.parity || "None")] || "n"
  } data=${Number(cfg?.dataBits || 8)} stop=${Number(cfg?.stopBits || 1)}`;
  const script = `$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); cmd /c "${command}" 2>&1 | Out-String`;
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 4000,
  });
  const output = `${result.stdout || ""}\n${result.stderr || ""}`.replace(/\0/g, "").trim();
  if (/not supported by this serial device/i.test(output) || /不支持/i.test(output)) {
    return { modeSetStatus: "unsupported", modeSetOutput: output };
  }
  if (/not currently available/i.test(output) || /不可用/i.test(output)) {
    return { modeSetStatus: "unavailable", modeSetOutput: output };
  }
  if (result.status === 0) {
    return { modeSetStatus: "ok", modeSetOutput: output };
  }
  if (output) {
    return { modeSetStatus: "fail", modeSetOutput: output };
  }
  return { modeSetStatus: "unknown", modeSetOutput: output };
}

function handleScaleTestRawChunk(chunk) {
  scaleTestDataBuffer += String(chunk || "");
  if (scaleTestDataBuffer.length > 8192) {
    scaleTestDataBuffer = scaleTestDataBuffer.slice(-4096);
  }

  const lineParts = scaleTestDataBuffer.split(/\r\n|\n|\r/);
  scaleTestDataBuffer = lineParts.pop() || "";
  for (const line of lineParts) {
    const parsed = parseScaleFrame(line);
    if (!parsed) {
      continue;
    }
    scaleTestState.raw = parsed.raw;
    scaleTestState.source = "ascii";
    scaleTestState.weightType = parsed.status.weightType;
    scaleTestState.stable = parsed.status.stability === "stable";
    if (parsed.valueGram != null) {
      scaleTestState.weightGram = parsed.valueGram;
      scaleTestState.updatedAt = new Date().toISOString();
      scaleTestState.status = "streaming";
      scaleTestState.error = "";
    }
  }

  let idx = scaleTestDataBuffer.indexOf("=");
  while (idx >= 0) {
    const segment = scaleTestDataBuffer.slice(0, idx + 1);
    scaleTestDataBuffer = scaleTestDataBuffer.slice(idx + 1);
    const parsed = parseScaleFrame(segment);
    if (parsed) {
      scaleTestState.raw = parsed.raw;
      scaleTestState.source = "ascii";
      scaleTestState.weightType = parsed.status.weightType;
      scaleTestState.stable = parsed.status.stability === "stable";
      if (parsed.valueGram != null) {
        scaleTestState.weightGram = parsed.valueGram;
        scaleTestState.updatedAt = new Date().toISOString();
        scaleTestState.status = "streaming";
        scaleTestState.error = "";
      }
    }
    idx = scaleTestDataBuffer.indexOf("=");
  }
}

function handleScaleTestHexChunk(hexChunk) {
  scaleTestHexBuffer += String(hexChunk || "");
  if (scaleTestHexBuffer.length > 8192) {
    scaleTestHexBuffer = scaleTestHexBuffer.slice(-4096);
  }
  const parsed = tryParseModbusWeight(scaleTestHexBuffer);
  if (!parsed) {
    return;
  }
  scaleTestState.raw = parsed.raw;
  scaleTestState.source = "modbus";
  scaleTestState.weightType = "net";
  scaleTestState.stable = true;
  scaleTestState.weightGram = parsed.valueGram;
  scaleTestState.updatedAt = new Date().toISOString();
  scaleTestState.status = "streaming";
  scaleTestState.error = "";
  scaleTestHexBuffer = "";
}

function handleScaleTestMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return;
  }
  if (msg.type === "state") {
    scaleTestState.running = true;
    scaleTestState.status = String(msg.state || "open");
    if (scaleTestState.status === "open") {
      scaleTestState.error = "";
    }
    return;
  }
  if (msg.type === "error") {
    scaleTestState.running = false;
    scaleTestState.status = "error";
    scaleTestState.error = normalizeScaleErrorMessage(String(msg.error || "串口读取错误"));
    return;
  }
  if (msg.type === "raw") {
    scaleTestState.running = true;
    handleScaleTestRawChunk(msg.data || "");
    handleScaleTestHexChunk(msg.hex || "");
  }
}

function handleScaleTestStdout(buffer) {
  scaleTestStdoutBuffer += buffer.toString("utf8");
  const lines = scaleTestStdoutBuffer.split(/\r?\n/);
  scaleTestStdoutBuffer = lines.pop() || "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const msg = JSON.parse(trimmed);
      handleScaleTestMessage(msg);
    } catch {
      scaleTestState.running = false;
      scaleTestState.status = "error";
      scaleTestState.error = `串口输出解析失败: ${trimmed.slice(0, 80)}`;
    }
  }
}

async function stopScaleContinuousTest(reason = "") {
  scaleTestStopRequested = true;
  if (scaleTestProc) {
    try {
      scaleTestProc.kill();
    } catch {}
    scaleTestProc = null;
  }
  scaleTestStdoutBuffer = "";
  scaleTestDataBuffer = "";
  scaleTestHexBuffer = "";
  scaleTestState.running = false;
  scaleTestState.status = reason ? "stopped" : "idle";
  if (reason) {
    scaleTestState.error = "";
  }
  const shouldResume = scaleTestShouldResumeReader;
  scaleTestShouldResumeReader = false;
  if (shouldResume) {
    resumeMainScaleReaderAfterTest(true);
  }
}

async function startScaleContinuousTest(inputConfig) {
  const normalized = normalizeMonitorConfig({
    ...monitorConfig,
    ...inputConfig,
    weightSource: "rs232",
  });
  const cfg = buildReaderCfgFromMonitorConfig(normalized);
  const probe = {
    ...runCreateFileProbe(cfg),
    ...runModeSetProbe(cfg),
  };
  if (!cfg.port) {
    const diagnostic = buildScaleErrorDiagnostic("未填写串口号（如 COM3）", cfg, "validate", probe);
    return {
      ok: true,
      started: false,
      state: {
        running: false,
        status: "error",
        error: diagnostic.normalizedMessage,
        diagnostic,
      },
    };
  }

  await stopScaleContinuousTest("");
  const shouldResume = await suspendMainScaleReaderForTest();
  scaleTestShouldResumeReader = shouldResume;
  scaleTestStopRequested = false;
  scaleTestProbe = probe;
  scaleTestConfig = cfg;
  scaleTestState = {
    running: true,
    status: "connecting",
    error: "",
    raw: "",
    source: "ascii",
    weightGram: null,
    stable: null,
    weightType: "unknown",
    updatedAt: "",
  };

  const encodedScript = Buffer.from(buildScaleReaderScript(cfg), "utf16le").toString("base64");
  const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
    windowsHide: true,
  });
  scaleTestProc = child;
  child.stdout.on("data", (chunk) => handleScaleTestStdout(chunk));
  child.stderr.on("data", (chunk) => {
    const text = normalizeScaleErrorMessage(sanitizePowerShellStderr(chunk));
    if (text) {
      scaleTestState.running = false;
      scaleTestState.status = "error";
      scaleTestState.error = text;
    }
  });
  child.on("exit", () => {
    scaleTestProc = null;
    scaleTestStdoutBuffer = "";
    scaleTestDataBuffer = "";
    scaleTestHexBuffer = "";
    const shouldResumeReader = scaleTestShouldResumeReader;
    scaleTestShouldResumeReader = false;
    if (scaleTestStopRequested) {
      scaleTestStopRequested = false;
      scaleTestState.running = false;
      if (scaleTestState.status !== "idle") {
        scaleTestState.status = "stopped";
      }
      resumeMainScaleReaderAfterTest(shouldResumeReader);
      return;
    }
    scaleTestState.running = false;
    if (scaleTestState.status !== "error") {
      scaleTestState.status = "stopped";
    }
    resumeMainScaleReaderAfterTest(shouldResumeReader);
  });

  return {
    ok: true,
    started: true,
    state: {
      running: true,
      status: "connecting",
      error: "",
    },
  };
}

function getScaleContinuousTestState() {
  const base = {
    ...scaleTestState,
    data:
      Number.isFinite(scaleTestState.weightGram) && scaleTestState.weightGram != null
        ? {
            source: scaleTestState.source === "modbus" ? "modbus" : "ascii",
            weightGram: Number(Number(scaleTestState.weightGram).toFixed(3)),
            stable: scaleTestState.stable,
            weightType: scaleTestState.weightType || "unknown",
            raw: scaleTestState.raw || "",
          }
        : undefined,
  };
  if (!scaleTestState.error || !scaleTestConfig) {
    return { ok: true, state: base };
  }
  return {
    ok: true,
    state: {
      ...base,
      diagnostic: buildScaleErrorDiagnostic(
        scaleTestState.error,
        scaleTestConfig,
        scaleTestState.status || "runtime",
        scaleTestProbe,
      ),
    },
  };
}

async function runScaleReadTest(inputConfig) {
  const normalized = normalizeMonitorConfig({
    ...monitorConfig,
    ...inputConfig,
    weightSource: "rs232",
  });
  const cfg = buildReaderCfgFromMonitorConfig(normalized);
  const shouldResumeReader = await suspendMainScaleReaderForTest();
  const probe = {
    ...runCreateFileProbe(cfg),
    ...runModeSetProbe(cfg),
  };
  if (!cfg.port) {
    const diagnostic = buildScaleErrorDiagnostic("未填写串口号（如 COM3）", cfg, "validate", probe);
    if (shouldResumeReader) {
      startScaleReader();
    }
    return {
      ok: true,
      success: false,
      error: diagnostic.normalizedMessage,
      diagnostic,
    };
  }

  const finalize = (payload) => {
    resumeMainScaleReaderAfterTest(shouldResumeReader);
    return payload;
  };

  const encodedScript = Buffer.from(buildScaleReadTestScript(cfg), "utf16le").toString("base64");
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 7000,
  });

  if (result.error) {
    const diagnostic = buildScaleErrorDiagnostic(String(result.error), cfg, "spawn", probe);
    return finalize({
      ok: true,
      success: false,
      error: diagnostic.normalizedMessage,
      diagnostic,
    });
  }

  const stdout = String(result.stdout || "").trim();
  const stderr = sanitizePowerShellStderr(result.stderr);
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const lastLine = lines.length ? lines[lines.length - 1] : "";

  let payload = null;
  if (lastLine) {
    try {
      payload = JSON.parse(lastLine);
    } catch {}
  }

  if (!payload || typeof payload !== "object") {
    const raw = stderr || stdout || "串口测试输出为空";
    const diagnostic = buildScaleErrorDiagnostic(raw, cfg, "parse", probe);
    return finalize({
      ok: true,
      success: false,
      error: diagnostic.normalizedMessage,
      diagnostic,
    });
  }

  if (!payload.success) {
    const raw = String(payload.error || stderr || "串口测试失败");
    const diagnostic = buildScaleErrorDiagnostic(raw, cfg, String(payload.stage || "runtime"), probe);
    return finalize({
      ok: true,
      success: false,
      error: diagnostic.normalizedMessage,
      diagnostic,
    });
  }

  const asciiChunk = String(payload.ascii || "");
  const hexChunk = String(payload.hex || "");
  const lineParts = asciiChunk.split(/\r\n|\n|\r/).filter(Boolean);
  for (const line of lineParts) {
    const parsed = parseScaleFrame(line);
    if (parsed?.valueGram != null) {
      return finalize({
        ok: true,
        success: true,
        data: {
          source: "ascii",
          weightGram: Number(parsed.valueGram.toFixed(3)),
          stable: parsed.status?.stability === "stable",
          weightType: parsed.status?.weightType || "unknown",
          raw: parsed.raw || line.trim(),
        },
      });
    }
  }

  let asciiBuffer = asciiChunk;
  let idx = asciiBuffer.indexOf("=");
  while (idx >= 0) {
    const segment = asciiBuffer.slice(0, idx + 1);
    asciiBuffer = asciiBuffer.slice(idx + 1);
    const parsed = parseScaleFrame(segment);
    if (parsed?.valueGram != null) {
      return finalize({
        ok: true,
        success: true,
        data: {
          source: "ascii",
          weightGram: Number(parsed.valueGram.toFixed(3)),
          stable: parsed.status?.stability === "stable",
          weightType: parsed.status?.weightType || "unknown",
          raw: parsed.raw || segment.trim(),
        },
      });
    }
    idx = asciiBuffer.indexOf("=");
  }

  const modbusParsed = tryParseModbusWeight(hexChunk);
  if (modbusParsed?.valueGram != null) {
    return finalize({
      ok: true,
      success: true,
      data: {
        source: "modbus",
        weightGram: Number(modbusParsed.valueGram.toFixed(3)),
        stable: true,
        weightType: "net",
        raw: modbusParsed.raw || "",
      },
    });
  }

  const diagnostic = buildScaleErrorDiagnostic(
    `已读取到串口原始数据，但未能解析为重量帧。ASCII=${asciiChunk || "-"} HEX=${hexChunk || "-"}`,
    cfg,
    "parse",
    probe,
  );
  return finalize({
    ok: true,
    success: false,
    error: diagnostic.normalizedMessage,
    diagnostic,
  });
}

function parseNumericValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim().replace(/,/g, "").replace(/，/g, "");
  if (!text) {
    return null;
  }
  const factor = /kg/i.test(text) ? 1000 : 1;
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) {
    return null;
  }
  const num = Number(match[0]) * factor;
  return Number.isFinite(num) ? num : null;
}

function normalizeText(value) {
  return String(value || "")
    .replace(/\s+/g, "")
    .replace(/[（）]/g, (ch) => (ch === "（" ? "(" : ")"))
    .toLowerCase();
}

function resolveMaterialName(rawName) {
  const normalizedRaw = normalizeText(rawName);
  if (!normalizedRaw) {
    return null;
  }
  for (const [canonical, aliases] of Object.entries(MATERIAL_ALIAS_MAP)) {
    for (const alias of aliases) {
      const normalizedAlias = normalizeText(alias);
      if (normalizedRaw.includes(normalizedAlias) || normalizedAlias.includes(normalizedRaw)) {
        return canonical;
      }
    }
  }
  return null;
}

function getLatestExcelMeta(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) {
    return null;
  }
  let entries;
  try {
    entries = fs.readdirSync(folderPath, { withFileTypes: true });
  } catch {
    return null;
  }

  const excelFiles = entries
    .filter((entry) => entry.isFile())
    .filter((entry) => /\.(xlsx|xlsm|xls)$/i.test(entry.name))
    .map((entry) => {
      const filePath = path.join(folderPath, entry.name);
      const stats = fs.statSync(filePath);
      return {
        filePath,
        mtimeMs: stats.mtimeMs,
        updatedAt: new Date(stats.mtimeMs).toISOString(),
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  return excelFiles[0] || null;
}

function readWorkbookSafe(filePath) {
  try {
    return XLSX.readFile(filePath, { cellDates: false });
  } catch {
    return null;
  }
}

function detectKeyByTokens(keys, tokens) {
  return keys.find((key) => tokens.some((token) => normalizeText(key).includes(normalizeText(token))));
}

function parseHistoricalDoseFromExcel(filePath) {
  const workbook = readWorkbookSafe(filePath);
  if (!workbook) {
    return [];
  }

  const entries = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const jsonRows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
    if (jsonRows.length > 0) {
      for (const row of jsonRows) {
        const keys = Object.keys(row);
        if (!keys.length) {
          continue;
        }
        const materialNameKey = detectKeyByTokens(keys, ["原料", "药材", "品名", "名称"]);
        const materialWeightKey = detectKeyByTokens(keys, ["推荐量", "用量", "重量", "标准量", "实配量", "target", "weight"]);
        const tempKey = detectKeyByTokens(keys, ["温度", "temperature"]);
        const humidityKey = detectKeyByTokens(keys, ["湿度", "humidity"]);
        const phKey = detectKeyByTokens(keys, ["ph", "酸碱"]);
        const dateKey = detectKeyByTokens(keys, ["日期", "时间", "date"]);

        const materials = {};
        for (const key of keys) {
          const canonical = resolveMaterialName(key);
          if (!canonical) {
            continue;
          }
          const num = parseNumericValue(row[key]);
          if (num != null && num > 0) {
            materials[canonical] = Number(num.toFixed(2));
          }
        }

        if (materialNameKey && materialWeightKey) {
          const singleName = resolveMaterialName(row[materialNameKey]);
          const singleWeight = parseNumericValue(row[materialWeightKey]);
          if (singleName && singleWeight != null && singleWeight > 0) {
            materials[singleName] = Number(singleWeight.toFixed(2));
          }
        }

        if (!Object.keys(materials).length) {
          continue;
        }

        entries.push({
          temperature: tempKey ? parseNumericValue(row[tempKey]) : null,
          humidity: humidityKey ? parseNumericValue(row[humidityKey]) : null,
          ph: phKey ? parseNumericValue(row[phKey]) : null,
          date: dateKey ? String(row[dateKey] || "") : "",
          materials,
          sheetName,
        });
      }
    }

    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });
    for (const row of rows) {
      let matchedName = null;
      for (const cell of row) {
        const canonical = resolveMaterialName(cell);
        if (canonical) {
          matchedName = canonical;
          break;
        }
      }
      if (!matchedName) {
        continue;
      }
      const values = row.map((cell) => parseNumericValue(cell)).filter((num) => num != null && num > 0);
      if (!values.length) {
        continue;
      }
      entries.push({
        temperature: null,
        humidity: null,
        ph: null,
        date: "",
        materials: { [matchedName]: Number(values[values.length - 1].toFixed(2)) },
        sheetName,
      });
    }
  }

  return entries;
}

function parseHistoricalDoseFromJson(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.records) ? raw.records : [];
    return arr
      .map((row) => {
        const materials = {};
        for (const [k, v] of Object.entries(row || {})) {
          const canonical = resolveMaterialName(k);
          const n = parseNumericValue(v);
          if (canonical && n != null && n > 0) {
            materials[canonical] = Number(n.toFixed(2));
          }
        }
        if (!Object.keys(materials).length) {
          return null;
        }
        return {
          temperature: parseNumericValue(row.temperature ?? row.温度),
          humidity: parseNumericValue(row.humidity ?? row.湿度),
          ph: parseNumericValue(row.ph ?? row.PH ?? row.酸碱度),
          date: String(row.date ?? row.日期 ?? row.time ?? row.时间 ?? ""),
          materials,
          sheetName: "json",
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function parseHistoricalDoseKnowledge(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return [];
  }
  if (/\.json$/i.test(filePath)) {
    return parseHistoricalDoseFromJson(filePath);
  }
  return parseHistoricalDoseFromExcel(filePath);
}

function buildDoseKnowledgeSummary(entries, filePath) {
  const materialStats = {};
  let withEnvCount = 0;
  for (const item of entries) {
    if (item.temperature != null || item.humidity != null || item.ph != null) {
      withEnvCount += 1;
    }
    for (const [name, value] of Object.entries(item.materials || {})) {
      if (value == null || !Number.isFinite(value)) {
        continue;
      }
      if (!materialStats[name]) {
        materialStats[name] = { count: 0, min: value, max: value, avg: 0, sum: 0 };
      }
      const s = materialStats[name];
      s.count += 1;
      s.sum += value;
      s.min = Math.min(s.min, value);
      s.max = Math.max(s.max, value);
      s.avg = s.sum / s.count;
    }
  }

  const simplified = {};
  for (const [name, s] of Object.entries(materialStats)) {
    simplified[name] = {
      count: s.count,
      min: Number(s.min.toFixed(2)),
      max: Number(s.max.toFixed(2)),
      avg: Number(s.avg.toFixed(2)),
    };
  }

  const recentSamples = entries.slice(-5).map((entry) => ({
    temperature: entry.temperature,
    humidity: entry.humidity,
    ph: entry.ph,
    date: entry.date,
    materials: entry.materials,
  }));

  return {
    filePath,
    totalRecords: entries.length,
    envRecords: withEnvCount,
    materialStats: simplified,
    recentSamples,
  };
}

function getDoseKnowledgeSummary() {
  const filePath = monitorConfig?.doseHistoryFile || "";
  if (!filePath || !fs.existsSync(filePath)) {
    return { filePath, totalRecords: 0, envRecords: 0, materialStats: {}, recentSamples: [] };
  }
  const entries = parseHistoricalDoseKnowledge(filePath);
  return buildDoseKnowledgeSummary(entries, filePath);
}

function extractPhFromWorkbook(workbook) {
  const labelPattern = /(ph|酸碱|酸度)/i;
  let fallback = null;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });

    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r];
      for (let c = 0; c < row.length; c += 1) {
        const text = String(row[c] || "");
        const inlineMatch = text.match(/ph[^0-9-]*(-?\d+(\.\d+)?)/i);
        if (inlineMatch) {
          const inlineNum = Number(inlineMatch[1]);
          if (Number.isFinite(inlineNum) && inlineNum >= 0 && inlineNum <= 14) {
            return Number(inlineNum.toFixed(2));
          }
        }

        if (!labelPattern.test(normalizeText(text))) {
          continue;
        }

        const candidates = [
          row[c + 1],
          row[c + 2],
          row[c - 1],
          rows[r + 1]?.[c],
          rows[r + 1]?.[c + 1],
          rows[r - 1]?.[c],
        ];
        for (const candidate of candidates) {
          const num = parseNumericValue(candidate);
          if (num != null && num >= 0 && num <= 14) {
            return Number(num.toFixed(2));
          }
        }
      }

      for (const cell of row) {
        const num = parseNumericValue(cell);
        if (num != null && num >= 0 && num <= 14) {
          fallback = num;
        }
      }
    }
  }

  return fallback == null ? null : Number(fallback.toFixed(2));
}

function detectWeightColumns(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i += 1) {
    const header = rows[i].map((cell) => normalizeText(cell));
    const nameIndex = header.findIndex((x) => x.includes("原料") || x.includes("药材") || x.includes("名称"));
    const weightIndex = header.findIndex(
      (x) => x.includes("实配") || x.includes("实际") || x.includes("重量") || x.includes("weight") || x === "g",
    );
    if (nameIndex >= 0 && weightIndex >= 0) {
      return { headerRow: i, nameIndex, weightIndex };
    }
  }
  return null;
}

function detectSingleWeightColumn(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i += 1) {
    const header = rows[i].map((cell) => normalizeText(cell));
    const idx = header.findIndex((x) => {
      if (!x || !x.includes("重量")) {
        return false;
      }
      // Prefer the true weight column and avoid flow-rate columns.
      return !x.includes("流量");
    });
    if (idx >= 0) {
      return { headerRow: i, weightIndex: idx };
    }
  }
  return null;
}

function extractWeightsFromWorkbook(workbook) {
  const weights = {};

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });
    const columns = detectWeightColumns(rows);

    if (columns) {
      for (let i = columns.headerRow + 1; i < rows.length; i += 1) {
        const row = rows[i];
        const name = resolveMaterialName(row[columns.nameIndex]);
        if (!name) {
          continue;
        }
        const value = parseNumericValue(row[columns.weightIndex]);
        if (value != null && value > 0) {
          weights[name] = Number(value.toFixed(2));
        }
      }
    }

    const singleWeight = detectSingleWeightColumn(rows);
    if (singleWeight) {
      let latestWeight = null;
      for (let i = singleWeight.headerRow + 1; i < rows.length; i += 1) {
        const value = parseNumericValue(rows[i]?.[singleWeight.weightIndex]);
        if (value != null && value > 0) {
          latestWeight = value;
        }
      }
      if (latestWeight != null) {
        weights.__realtime_total__ = Number(latestWeight.toFixed(2));
      }
    }

    for (const row of rows) {
      let matchedName = null;
      for (const cell of row) {
        matchedName = resolveMaterialName(cell);
        if (matchedName) {
          break;
        }
      }
      if (!matchedName) {
        continue;
      }
      const values = row.map((cell) => parseNumericValue(cell)).filter((num) => num != null && num > 0);
      if (values.length > 0) {
        weights[matchedName] = Number(values[values.length - 1].toFixed(2));
      }
    }
  }

  return weights;
}

function getRealtimeMonitorData() {
  const result = {
    ph: null,
    weights: {},
    phFilePath: "",
    weightFilePath: "",
    phUpdatedAt: "",
    weightUpdatedAt: "",
    scaleState: scaleRealtimeState,
    scaleError: scaleRealtimeError,
    scaleRaw: scaleRealtimeRaw,
    scaleStable: scaleRealtimeStable,
    scaleWeightType: scaleRealtimeWeightType,
  };

  const phMeta = getLatestExcelMeta(monitorConfig?.phFolder || "");
  if (phMeta) {
    const workbook = readWorkbookSafe(phMeta.filePath);
    if (workbook) {
      result.ph = extractPhFromWorkbook(workbook);
      result.phFilePath = phMeta.filePath;
      result.phUpdatedAt = phMeta.updatedAt;
    }
  }

  if (monitorConfig?.weightSource === "rs232") {
    startScaleReader();
    if (Number.isFinite(scaleRealtimeWeightGram)) {
      result.weights.__realtime_total__ = Number(Number(scaleRealtimeWeightGram).toFixed(3));
    }
    result.weightFilePath = monitorConfig?.scalePort
      ? `RS232:${monitorConfig.scalePort}`
      : "RS232:未配置串口";
    result.weightUpdatedAt = scaleRealtimeUpdatedAt || "";
  } else {
    stopScaleReader("");
    const weightMeta = getLatestExcelMeta(monitorConfig?.weightFolder || "");
    if (weightMeta) {
      const workbook = readWorkbookSafe(weightMeta.filePath);
      if (workbook) {
        result.weights = extractWeightsFromWorkbook(workbook);
        result.weightFilePath = weightMeta.filePath;
        result.weightUpdatedAt = weightMeta.updatedAt;
      }
    }
  }

  return result;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 920,
    minWidth: 1100,
    minHeight: 760,
    title: "中药实验智能监控系统",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (app.isPackaged) {
    mainWindow.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  } else {
    mainWindow.loadURL("http://localhost:5173");
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
}

function buildFallbackBatchOrder(input, doseKnowledgeSummary = null) {
  const baseWeights = [25, 25, 15, 10, 12.5, 15, 15, 10, 12.5];
  const humidity = Number(input?.humidity) || 50;
  const temp = Number(input?.temperature) || 25;
  const ph = Number(input?.ph) || 6.8;
  const humidityFactor = humidity > 70 ? 1.02 : humidity < 35 ? 0.98 : 1;
  const tempFactor = temp > 30 ? 0.99 : temp < 15 ? 1.01 : 1;
  const phFactor = ph > 7.2 ? 0.99 : ph < 6.2 ? 1.01 : 1;
  const factor = humidityFactor * tempFactor * phFactor;

  const fromKnowledge = MATERIAL_NAMES.map((name, i) => {
    const stat = doseKnowledgeSummary?.materialStats?.[name] || null;
    if (!stat || !Number.isFinite(Number(stat.avg))) {
      return Number((baseWeights[i] * factor).toFixed(2));
    }
    return Number((Number(stat.avg) * factor).toFixed(2));
  });

  return {
    batchNo: `AI-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`,
    productName: "银翘解毒丸",
    spec: "9g*30丸",
    productionDate: new Date().toISOString().slice(0, 10),
    manufacturer: "AI建议批令",
    materials: MATERIAL_NAMES.map((name, i) => ({
      name,
      targetWeight: fromKnowledge[i],
      actualWeight: fromKnowledge[i],
      supplier: "",
      origin: "",
      certificate: "有",
    })),
    llmSource: "fallback",
    llmNote: doseKnowledgeSummary?.totalRecords
      ? "未检测到可用的大模型 API 配置，已结合历史药剂知识库与环境参数生成建议批令。"
      : "未检测到可用的大模型 API 配置，已使用环境参数规则生成建议批令。",
  };
}

function normalizeLlmBaseUrl(url) {
  const value = String(url || "").trim().replace(/\/+$/, "");
  if (!value) {
    return "";
  }
  if (value.endsWith("/chat/completions")) {
    return value.slice(0, -"/chat/completions".length);
  }
  if (value.endsWith("/responses")) {
    return value.slice(0, -"/responses".length);
  }
  return value;
}

function getEffectiveLlmConfig() {
  return {
    baseUrl: normalizeLlmBaseUrl(monitorConfig?.llmBaseUrl || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"),
    apiKey: String(monitorConfig?.llmApiKey || process.env.OPENAI_API_KEY || "").trim(),
    model: String(monitorConfig?.llmModel || process.env.OPENAI_MODEL || "gpt-4.1-mini").trim(),
  };
}

function parseJsonFromText(textOutput) {
  try {
    return JSON.parse(textOutput);
  } catch {
    const match = String(textOutput || "").match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error("LLM response is not valid JSON.");
    }
    return JSON.parse(match[0]);
  }
}

async function callOpenAICompatibleChatCompletions({ baseUrl, apiKey, model, prompt }) {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0.2,
    }),
  });

  if (!response.ok) {
    const txt = await response.text();
    throw new Error(`LLM API failed: ${response.status} ${txt}`);
  }

  const data = await response.json();
  const content =
    data.choices?.[0]?.message?.content ||
    data.output_text ||
    data.output?.[0]?.content?.[0]?.text ||
    "";
  return parseJsonFromText(content);
}

async function generateBatchOrderWithLLM(input, doseKnowledgeSummary = null) {
  const llmConfig = getEffectiveLlmConfig();
  const apiKey = llmConfig.apiKey;
  if (!apiKey) {
    return buildFallbackBatchOrder(input, doseKnowledgeSummary);
  }

  const baseUrl = llmConfig.baseUrl;
  const model = llmConfig.model;
  const prompt = `
你是中药生产批令助手。根据环境信息和历史药剂知识库生成银翘解毒丸的建议批令。
要求:
1) 优先参考历史药剂数据中的统计与样本趋势。
2) 当前环境输入（温度/湿度/pH）用于微调推荐量。
3) 若历史数据缺失某味药材，按常规标准量给出并在 llmNote 说明。
必须只返回 JSON，不能有解释文字。
JSON 结构:
{
  "batchNo": "string",
  "productName": "银翘解毒丸",
  "spec": "9g*30丸",
  "productionDate": "YYYY-MM-DD",
  "manufacturer": "string",
  "materials": [
    {"name":"金银花","targetWeight":25.0,"actualWeight":25.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"连翘","targetWeight":25.0,"actualWeight":25.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"薄荷","targetWeight":15.0,"actualWeight":15.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"荆芥","targetWeight":10.0,"actualWeight":10.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"淡豆豉","targetWeight":12.5,"actualWeight":12.5,"supplier":"","origin":"","certificate":"有"},
    {"name":"牛蒡子(炒)","targetWeight":15.0,"actualWeight":15.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"桔梗","targetWeight":15.0,"actualWeight":15.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"淡竹叶","targetWeight":10.0,"actualWeight":10.0,"supplier":"","origin":"","certificate":"有"},
    {"name":"甘草","targetWeight":12.5,"actualWeight":12.5,"supplier":"","origin":"","certificate":"有"}
  ],
  "llmNote": "string"
}

环境输入:
${JSON.stringify(input, null, 2)}

历史药剂知识库摘要:
${JSON.stringify(doseKnowledgeSummary || { totalRecords: 0 }, null, 2)}
`;

  const parsed = await callOpenAICompatibleChatCompletions({ baseUrl, apiKey, model, prompt });
  parsed.llmSource = "openai-compatible";
  return parsed;
}

app.whenReady().then(async () => {
  await initDb();
  loadMonitorConfig();
  if (monitorConfig.weightSource === "rs232") {
    startScaleReader();
  }

  ipcMain.handle("experiment:save", (_, payload) => {
    const id = upsertExperiment(payload);
    return { ok: true, id };
  });

  ipcMain.handle("experiment:list", () => {
    return queryRows(
      `SELECT id, batch_no as batchNo, product_name as productName, production_date as productionDate,
              created_at as createdAt, updated_at as updatedAt
       FROM experiments
       ORDER BY datetime(updated_at) DESC`,
    );
  });

  ipcMain.handle("experiment:get", (_, id) => {
    const rows = queryRows("SELECT data_json as dataJson FROM experiments WHERE id = ?", [id]);
    if (!rows.length) {
      return null;
    }
    return JSON.parse(rows[0].dataJson);
  });

  ipcMain.handle("experiment:delete", (_, id) => {
    db.run("DELETE FROM experiments WHERE id = ?", [id]);
    persistDb();
    return { ok: true };
  });

  ipcMain.handle("experiment:dbPath", () => dbFilePath);

  ipcMain.handle("experiment:savePdf", async (_, { fileName, dataBase64 }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "导出实验报告 PDF",
      defaultPath: fileName,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });

    if (canceled || !filePath) {
      return { ok: false, canceled: true };
    }

    const base64Body = dataBase64.replace(/^data:application\/pdf;base64,/, "");
    fs.writeFileSync(filePath, Buffer.from(base64Body, "base64"));
    return { ok: true, filePath };
  });

  ipcMain.handle("llm:generateBatchOrder", async (_, envInput) => {
    try {
      const doseKnowledgeSummary = getDoseKnowledgeSummary();
      const data = await generateBatchOrderWithLLM(envInput, doseKnowledgeSummary);
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });

  ipcMain.handle("monitor:getConfig", () => monitorConfig);

  ipcMain.handle("monitor:setConfig", (_, payload) => {
    monitorConfig = normalizeMonitorConfig({ ...monitorConfig, ...payload });
    persistMonitorConfig();
    if (monitorConfig.weightSource === "rs232") {
      startScaleReader();
    } else {
      stopScaleReader("");
    }
    return { ok: true, config: monitorConfig };
  });

  ipcMain.handle("monitor:listSerialPorts", () => {
    try {
      return { ok: true, data: listSerialPortsFromSystem() };
    } catch (error) {
      return { ok: false, error: String(error), data: [] };
    }
  });

  ipcMain.handle("monitor:startScaleContinuousTest", async (_, payload) => {
    try {
      return await startScaleContinuousTest(payload || {});
    } catch (error) {
      const cfg = buildReaderCfgFromMonitorConfig(normalizeMonitorConfig({ ...monitorConfig, ...(payload || {}) }));
      const probe = {
        ...runCreateFileProbe(cfg),
        ...runModeSetProbe(cfg),
      };
      const diagnostic = buildScaleErrorDiagnostic(String(error), cfg, "ipc", probe);
      return {
        ok: true,
        started: false,
        state: {
          running: false,
          status: "error",
          error: diagnostic.normalizedMessage,
          diagnostic,
        },
      };
    }
  });

  ipcMain.handle("monitor:stopScaleContinuousTest", async () => {
    try {
      await stopScaleContinuousTest("用户停止读取");
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });

  ipcMain.handle("monitor:getScaleContinuousTestState", () => {
    try {
      return getScaleContinuousTestState();
    } catch (error) {
      return {
        ok: true,
        state: {
          running: false,
          status: "error",
          error: String(error),
        },
      };
    }
  });

  ipcMain.handle("monitor:testScaleRead", async (_, payload) => {
    try {
      return await runScaleReadTest(payload || {});
    } catch (error) {
      const cfg = buildReaderCfgFromMonitorConfig(normalizeMonitorConfig({ ...monitorConfig, ...(payload || {}) }));
      const probe = {
        ...runCreateFileProbe(cfg),
        ...runModeSetProbe(cfg),
      };
      const diagnostic = buildScaleErrorDiagnostic(String(error), cfg, "ipc", probe);
      return { ok: true, success: false, error: diagnostic.normalizedMessage, diagnostic };
    }
  });

  ipcMain.handle("monitor:pickFolder", async (_, kind) => {
    const basePath = kind === "weight" ? monitorConfig.weightFolder : monitorConfig.phFolder;
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: kind === "weight" ? "选择药品重量监控文件夹" : "选择 pH 监控文件夹",
      defaultPath: basePath || app.getPath("documents"),
      properties: ["openDirectory"],
    });

    if (canceled || !filePaths?.length) {
      return { ok: true, canceled: true };
    }
    return { ok: true, path: filePaths[0] };
  });

  ipcMain.handle("monitor:pickDoseHistoryFile", async () => {
    const defaultPath = monitorConfig.doseHistoryFile || app.getPath("documents");
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "选择个人历史药剂用量文件",
      defaultPath,
      properties: ["openFile"],
      filters: [
        { name: "Data File", extensions: ["xlsx", "xlsm", "xls", "json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (canceled || !filePaths?.length) {
      return { ok: true, canceled: true };
    }
    return { ok: true, path: filePaths[0] };
  });

  ipcMain.handle("monitor:getDoseKnowledgeSummary", () => {
    try {
      return { ok: true, data: getDoseKnowledgeSummary() };
    } catch (error) {
      return {
        ok: false,
        error: String(error),
        data: { filePath: "", totalRecords: 0, envRecords: 0, materialStats: {}, recentSamples: [] },
      };
    }
  });

  ipcMain.handle("monitor:getRealtime", () => {
    try {
      return { ok: true, data: getRealtimeMonitorData() };
    } catch (error) {
      return {
        ok: false,
        error: String(error),
        data: {
          ph: null,
          weights: {},
          phFilePath: "",
          weightFilePath: "",
          phUpdatedAt: "",
          weightUpdatedAt: "",
          scaleState: "error",
          scaleError: String(error),
          scaleRaw: "",
          scaleStable: null,
          scaleWeightType: "unknown",
        },
      };
    }
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  void stopScaleContinuousTest("");
  stopScaleReader("");
  if (process.platform !== "darwin") {
    app.quit();
  }
});
