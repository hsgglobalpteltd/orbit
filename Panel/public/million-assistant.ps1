# ============================================================
# Million Assistant
# - Fetches Pending Orders from Cloud
# - Watches Million Delivery Order & Sales Invoice exports
# - Syncs DO & INV data to Cloud automatically
# - Unified Multi-Sequence .txt Engine with Floating Click-Through HUD
# - Emergency Stop Key: F12 | Pick Point Key: F8
# ============================================================

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Xml

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;

namespace Win32 {
    public class KeyHelper {
        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        [DllImport("user32.dll")]
        public static extern uint MapVirtualKey(uint uCode, uint uMapType);

        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const uint KEYEVENTF_KEYUP       = 0x0002;
        public const uint MOUSEEVENTF_LEFTDOWN  = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP    = 0x0004;

        public const int GWL_EXSTYLE        = -20;
        public const int WS_EX_TRANSPARENT  = 0x00000020;
        public const int WS_EX_TOOLWINDOW   = 0x00000080;
        public const int WS_EX_NOACTIVATE   = 0x08000000;

        public static void SendHardwareKey(byte vk, bool ctrl, bool shift, bool extended) {
            byte scan = (byte)MapVirtualKey(vk, 0);
            uint downFlags = extended ? KEYEVENTF_EXTENDEDKEY : 0;
            uint upFlags   = KEYEVENTF_KEYUP | (extended ? KEYEVENTF_EXTENDEDKEY : 0);

            if (ctrl)  keybd_event(0x11, (byte)MapVirtualKey(0x11, 0), 0, UIntPtr.Zero);
            if (shift) keybd_event(0x10, (byte)MapVirtualKey(0x10, 0), 0, UIntPtr.Zero);

            keybd_event(vk, scan, downFlags, UIntPtr.Zero);
            System.Threading.Thread.Sleep(25);
            keybd_event(vk, scan, upFlags, UIntPtr.Zero);

            if (shift) keybd_event(0x10, (byte)MapVirtualKey(0x10, 0), KEYEVENTF_KEYUP, UIntPtr.Zero);
            if (ctrl)  keybd_event(0x11, (byte)MapVirtualKey(0x11, 0), KEYEVENTF_KEYUP, UIntPtr.Zero);
        }

        public static void SendLeftClick(int x, int y, bool doubleClick) {
            SetCursorPos(x, y);
            System.Threading.Thread.Sleep(30);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            System.Threading.Thread.Sleep(25);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            if (doubleClick) {
                System.Threading.Thread.Sleep(65);
                mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
                System.Threading.Thread.Sleep(25);
                mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            }
        }

        public static string GetActiveWindowTitle() {
            IntPtr hWnd = GetForegroundWindow();
            if (hWnd == IntPtr.Zero) return "";
            StringBuilder sb = new StringBuilder(512);
            GetWindowText(hWnd, sb, sb.Capacity);
            return sb.ToString();
        }

        public static uint GetWindowProcessId(IntPtr hWnd) {
            if (hWnd == IntPtr.Zero) return 0;
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            return pid;
        }

        public static void SetHudClickThrough(IntPtr hWnd, bool clickThrough) {
            if (hWnd == IntPtr.Zero) return;
            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            if (clickThrough) {
                exStyle |= (WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW);
            } else {
                exStyle &= ~(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE);
                exStyle |= WS_EX_TOOLWINDOW;
            }
            SetWindowLong(hWnd, GWL_EXSTYLE, exStyle);
        }
    }
}
"@

# --- Cloud Endpoints & Local Network Paths ---
$script:queueApiUrl  = "https://orbit.hsgglobalpteltd.workers.dev/api/orders/million-json"
$script:doR2SyncUrl  = "https://orbit.hsgglobalpteltd.workers.dev/api/orders/million-r2/do"
$script:invR2SyncUrl = "https://orbit.hsgglobalpteltd.workers.dev/api/orders/million-r2/inv"
$script:doXmlPath    = "\\172.16.10.201\million\Account\HSG_Global\rptsdo1.xml"
$script:invXmlPath   = "\\172.16.10.201\million\Account\HSG_Global\rptsinv1_gst.xml"

# --- Storage Paths ---
$script:docsRoot      = [Environment]::GetFolderPath("MyDocuments")
if ([string]::IsNullOrWhiteSpace($script:docsRoot)) { $script:docsRoot = $env:USERPROFILE }
if ([string]::IsNullOrWhiteSpace($script:docsRoot)) {
    $script:docsRoot = if ($env:MILLION_ASSISTANT_HOME) { $env:MILLION_ASSISTANT_HOME } else { $PSScriptRoot }
}
$script:baseDir       = Join-Path $script:docsRoot "MillionAssistant"
$script:seqDir        = Join-Path $script:baseDir "Sequences"
$script:settingsPath  = Join-Path $script:baseDir "settings.json"
if (-not (Test-Path $script:baseDir)) { [void](New-Item -Path $script:baseDir -ItemType Directory -Force) }
if (-not (Test-Path $script:seqDir))  { [void](New-Item -Path $script:seqDir  -ItemType Directory -Force) }

# --- Global State ---
$script:ordersList       = New-Object System.Collections.ArrayList
$script:currentSteps     = New-Object System.Collections.ArrayList
$script:sequenceFiles    = New-Object System.Collections.ArrayList
$script:activeSeqName    = "Default DO Flow"
$script:isRunning        = $false
$script:cancelRequested  = $false
$script:pauseAction      = "" # "" | "continue" | "stop"
$script:isPickingPoint   = $false
$script:lastQueueHash    = ""
$script:lastDoXmlHash    = ""
$script:lastInvXmlHash   = ""
$script:isPolling        = $false
$script:hudTestActive    = $false
$script:targetHwnd       = [IntPtr]::Zero
$script:targetPid        = [uint32]0

function New-StepObj([string]$type, [string]$val, [int]$repeat = 1, [int]$x = 0, [int]$y = 0) {
    return [PSCustomObject]@{
        type   = $type
        value  = $val
        repeat = [Math]::Max(1, $repeat)
        x      = $x
        y      = $y
    }
}

function Format-StepDisplay([int]$index, $st) {
    $prefix = "$($index.ToString().PadLeft(2, '0')). "
    switch ($st.type) {
        "Loop Start"   {
            if ($st.value -eq "Repeat") { return "$prefix[LOOP START] Repeat x$($st.repeat)" }
            return "$prefix[LOOP START] $($st.value)"
        }
        "Loop End"     { return "$prefix[LOOP END]" }
        "Key"          { return "$prefix[KEY] $($st.value) x$($st.repeat)" }
        "Field"        { return "$prefix[FIELD] $($st.value)" }
        "Type"         { return "$prefix[TYPE] `"$($st.value)`"" }
        "Wait (ms)"    { return "$prefix[WAIT] $($st.value) ms" }
        "Pause"        { return "$prefix[PAUSE] $($st.value)" }
        "Click"        { return "$prefix[CLICK] `"$($st.value)`" ($($st.x), $($st.y))" }
        "Double Click" { return "$prefix[DBLCLICK] `"$($st.value)`" ($($st.x), $($st.y))" }
        default        { return "$prefix[$($st.type.ToUpper())] $($st.value)" }
    }
}

function Format-StepShortDesc($st) {
    switch ($st.type) {
        "Key"          { return "Key: $($st.value) x$($st.repeat)" }
        "Field"        { return "Field: $($st.value)" }
        "Type"         { return "Type: $($st.value)" }
        "Wait (ms)"    { return "Wait $($st.value) ms" }
        "Pause"        { return "Pause: $($st.value)" }
        "Click"        { return "Click: $($st.value) ($($st.x), $($st.y))" }
        "Double Click" { return "Double Click: $($st.value) ($($st.x), $($st.y))" }
        default        { return "$($st.type): $($st.value)" }
    }
}

function Convert-StepsToTxt($stepsArr) {
    $lines = New-Object System.Collections.ArrayList
    [void]$lines.Add("# Million Assistant Sequence (.txt)")
    $indent = 0
    foreach ($st in @($stepsArr)) {
        if ($st.type -eq "Loop End") { $indent = [Math]::Max(0, $indent - 1) }
        $pad = "  " * $indent
        switch ($st.type) {
            "Loop Start" {
                if ($st.value -eq "Repeat") {
                    [void]$lines.Add("$($pad)Loop Start : Repeat * $($st.repeat)")
                } else {
                    [void]$lines.Add("$($pad)Loop Start : $($st.value)")
                }
                $indent++
            }
            "Loop End" {
                [void]$lines.Add("$($pad)Loop End")
            }
            "Key" {
                if ([int]$st.repeat -gt 1) {
                    [void]$lines.Add("$($pad)Key : $($st.value) * $($st.repeat)")
                } else {
                    [void]$lines.Add("$($pad)Key : $($st.value)")
                }
            }
            "Field" {
                [void]$lines.Add("$($pad)Field : $($st.value)")
            }
            "Type" {
                [void]$lines.Add("$($pad)Type : $($st.value)")
            }
            "Wait (ms)" {
                [void]$lines.Add("$($pad)Wait : $($st.value)")
            }
            "Pause" {
                [void]$lines.Add("$($pad)Pause : $($st.value)")
            }
            "Click" {
                [void]$lines.Add("$($pad)Click : $($st.value) ($($st.x), $($st.y))")
            }
            "Double Click" {
                [void]$lines.Add("$($pad)Double Click : $($st.value) ($($st.x), $($st.y))")
            }
        }
    }
    return ($lines -join "`r`n")
}

function Parse-TxtToSteps([string]$rawText) {
    $list = New-Object System.Collections.ArrayList
    $lines = $rawText -split "`r?`n"
    foreach ($rawLine in $lines) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        if ($line.StartsWith("#") -or $line.StartsWith("//") -or $line.StartsWith(";")) { continue }
        $line = $line -replace '^-\s*', ''

        if ($line -match '^(?i)Loop\s*End\s*$') {
            [void]$list.Add((New-StepObj "Loop End" "" 1))
            continue
        }

        $colonIdx = $line.IndexOf(':')
        if ($colonIdx -lt 0) { continue }
        $cmd = $line.Substring(0, $colonIdx).Trim().ToLower()
        $arg = $line.Substring($colonIdx + 1).Trim()

        switch ($cmd) {
            "loop start" {
                if ($arg -match '^(?i)Repeat\s*\*\s*(\d+)$') {
                    [void]$list.Add((New-StepObj "Loop Start" "Repeat" ([int]$Matches[1])))
                } else {
                    [void]$list.Add((New-StepObj "Loop Start" $arg 1))
                }
            }
            "key" {
                $rep = 1
                $keyVal = $arg
                if ($arg -match '^(.*?)\s*\*\s*(\d+)$') {
                    $keyVal = $Matches[1].Trim()
                    $rep = [int]$Matches[2]
                }
                $keyVal = ($keyVal -replace '\s*\+\s*', '+')
                [void]$list.Add((New-StepObj "Key" $keyVal $rep))
            }
            "field" {
                [void]$list.Add((New-StepObj "Field" $arg 1))
            }
            "type" {
                [void]$list.Add((New-StepObj "Type" $arg 1))
            }
            "custom" {
                [void]$list.Add((New-StepObj "Type" $arg 1))
            }
            "wait" {
                [void]$list.Add((New-StepObj "Wait (ms)" $arg 1))
            }
            "wait (ms)" {
                [void]$list.Add((New-StepObj "Wait (ms)" $arg 1))
            }
            "pause" {
                $lbl = if ([string]::IsNullOrWhiteSpace($arg)) { "Verify entries, then click Continue" } else { $arg }
                [void]$list.Add((New-StepObj "Pause" $lbl 1))
            }
            "click" {
                if ($arg -match '^(.*?)\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)$') {
                    $lbl = $Matches[1].Trim()
                    if ([string]::IsNullOrWhiteSpace($lbl)) { $lbl = "Click Point" }
                    [void]$list.Add((New-StepObj "Click" $lbl 1 ([int]$Matches[2]) ([int]$Matches[3])))
                } else {
                    [void]$list.Add((New-StepObj "Click" $arg 1 0 0))
                }
            }
            "double click" {
                if ($arg -match '^(.*?)\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)$') {
                    $lbl = $Matches[1].Trim()
                    if ([string]::IsNullOrWhiteSpace($lbl)) { $lbl = "Double Click Point" }
                    [void]$list.Add((New-StepObj "Double Click" $lbl 1 ([int]$Matches[2]) ([int]$Matches[3])))
                } else {
                    [void]$list.Add((New-StepObj "Double Click" $arg 1 0 0))
                }
            }
        }
    }
    return $list
}

function Get-DefaultDoInvSteps {
    $list = New-Object System.Collections.ArrayList
    [void]$list.Add((New-StepObj "Key"        "Ctrl+Tab"              1))
    [void]$list.Add((New-StepObj "Loop Start" "Orders"                1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$list.Add((New-StepObj "Key"        "Down"                  3))
    [void]$list.Add((New-StepObj "Field"      "Customer"              1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$list.Add((New-StepObj "Key"        "Tab"                   3))
    [void]$list.Add((New-StepObj "Field"      "Purchase Order Number" 1))
    [void]$list.Add((New-StepObj "Key"        "Tab"                   4))
    [void]$list.Add((New-StepObj "Type"       "SALE OF HSG GOODS"     1))
    [void]$list.Add((New-StepObj "Key"        "Tab"                   4))
    [void]$list.Add((New-StepObj "Type"       "SALE OF HSG GOODS"     1))
    [void]$list.Add((New-StepObj "Key"        "Tab"                   4))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$list.Add((New-StepObj "Key"        "Down"                  1))
    [void]$list.Add((New-StepObj "Loop Start" "Items"                 1))
    [void]$list.Add((New-StepObj "Key"        "Down"                  3))
    [void]$list.Add((New-StepObj "Field"      "Item: SKU"             1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 8))
    [void]$list.Add((New-StepObj "Key"        "Delete"                1))
    [void]$list.Add((New-StepObj "Key"        "Down"                  3))
    [void]$list.Add((New-StepObj "Type"       "HSG"                   1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 2))
    [void]$list.Add((New-StepObj "Field"      "Item: Qty"             1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$list.Add((New-StepObj "Field"      "Item: Unit Amount"     1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$list.Add((New-StepObj "Field"      "Item: Total Amount"    1))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 9))
    [void]$list.Add((New-StepObj "Loop End"   ""                      1))
    [void]$list.Add((New-StepObj "Wait (ms)"  "5000"                  1))
    [void]$list.Add((New-StepObj "Key"        "Shift+Tab"             3))
    [void]$list.Add((New-StepObj "Key"        "Enter"                 2))
    [void]$list.Add((New-StepObj "Loop End"   ""                      1))
    [void]$list.Add((New-StepObj "Pause"      "Verify all DOs, then click Continue to Generate INV" 1))
    return $list
}

function Escape-SendKeys([string]$text) {
    if ([string]::IsNullOrEmpty($text)) { return "" }
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $text.ToCharArray()) {
        switch ($ch) {
            '+' { [void]$sb.Append('{+}') }
            '^' { [void]$sb.Append('{^}') }
            '%' { [void]$sb.Append('{%}') }
            '~' { [void]$sb.Append('{~}') }
            '(' { [void]$sb.Append('{(}') }
            ')' { [void]$sb.Append('{)}') }
            '{' { [void]$sb.Append('{{}') }
            '}' { [void]$sb.Append('{}}') }
            '[' { [void]$sb.Append('{[}') }
            ']' { [void]$sb.Append('{]}') }
            default { [void]$sb.Append($ch) }
        }
    }
    return $sb.ToString()
}

function Send-SpecialKey([string]$keyName) {
    switch ($keyName) {
        "Tab"            { [Win32.KeyHelper]::SendHardwareKey(0x09, $false, $false, $false) }
        "Shift+Tab"      { [Win32.KeyHelper]::SendHardwareKey(0x09, $false, $true,  $false) }
        "Ctrl+Tab"       { [Win32.KeyHelper]::SendHardwareKey(0x09, $true,  $false, $false) }
        "Ctrl+Shift+Tab" { [Win32.KeyHelper]::SendHardwareKey(0x09, $true,  $true,  $false) }
        "Enter"          { [Win32.KeyHelper]::SendHardwareKey(0x0D, $false, $false, $false) }
        "Down"           { [Win32.KeyHelper]::SendHardwareKey(0x28, $false, $false, $true)  }
        "Up"             { [Win32.KeyHelper]::SendHardwareKey(0x26, $false, $false, $true)  }
        "Left"           { [Win32.KeyHelper]::SendHardwareKey(0x25, $false, $false, $true)  }
        "Right"          { [Win32.KeyHelper]::SendHardwareKey(0x27, $false, $false, $true)  }
        "Space"          { [Win32.KeyHelper]::SendHardwareKey(0x20, $false, $false, $false) }
        "Backspace"      { [Win32.KeyHelper]::SendHardwareKey(0x08, $false, $false, $false) }
        "Delete"         { [Win32.KeyHelper]::SendHardwareKey(0x2E, $false, $false, $true)  }
        "Home"           { [Win32.KeyHelper]::SendHardwareKey(0x24, $false, $false, $true)  }
        "End"            { [Win32.KeyHelper]::SendHardwareKey(0x23, $false, $false, $true)  }
        "F2"             { [Win32.KeyHelper]::SendHardwareKey(0x71, $false, $false, $false) }
        "F4"             { [Win32.KeyHelper]::SendHardwareKey(0x73, $false, $false, $false) }
        "Esc"            { [Win32.KeyHelper]::SendHardwareKey(0x1B, $false, $false, $false) }
        default          { [System.Windows.Forms.SendKeys]::SendWait($keyName) }
    }
}

function Test-F12Pressed {
    $state = [Win32.KeyHelper]::GetAsyncKeyState(0x7B)
    return (($state -band 0x8000) -ne 0)
}

function Test-F8Pressed {
    $state = [Win32.KeyHelper]::GetAsyncKeyState(0x77)
    return (($state -band 0x8000) -ne 0)
}

function Test-EscPressed {
    $state = [Win32.KeyHelper]::GetAsyncKeyState(0x1B)
    return (($state -band 0x8000) -ne 0)
}

function Wait-Responsive([int]$ms) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $ms) {
        [System.Windows.Forms.Application]::DoEvents()
        if ($script:cancelRequested -or (Test-F12Pressed)) {
            $script:cancelRequested = $true
            return $false
        }
        Start-Sleep -Milliseconds 25
    }
    return $true
}

# --- Cell Reader Helper ---
function Get-SpreadsheetRowCells($rowNode, [string]$ssNs) {
    $map = @{}
    $colIdx = 1
    foreach ($cell in $rowNode.ChildNodes) {
        if ($cell.LocalName -ne "Cell") { continue }
        $idxAttr = $cell.GetAttribute("Index", $ssNs)
        if (-not [string]::IsNullOrWhiteSpace($idxAttr)) {
            $colIdx = [int]$idxAttr
        }
        $val = ""
        foreach ($child in $cell.ChildNodes) {
            if ($child.LocalName -eq "Data") {
                $val = "$($child.InnerText)".Trim()
                break
            }
        }
        if (-not [string]::IsNullOrWhiteSpace($val)) {
            $map[$colIdx] = $val
        }
        $colIdx++
    }
    return $map
}

# --- Parse Million Delivery Order Export ---
function Parse-MillionDoData([string]$filePath) {
    $doc = New-Object System.Xml.XmlDocument
    $doc.Load($filePath)
    $ssNs = "urn:schemas-microsoft-com:office:spreadsheet"
    $nsmgr = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
    $nsmgr.AddNamespace("ss", $ssNs)

    $wsNodes = $doc.SelectNodes("//ss:Worksheet", $nsmgr)
    $byPo = @{}

    foreach ($ws in $wsNodes) {
        $rows = $ws.SelectNodes(".//ss:Table/ss:Row", $nsmgr)
        $doNo = ""
        $doDate = ""
        $poRef = ""

        foreach ($row in $rows) {
            $cells = Get-SpreadsheetRowCells $row $ssNs
            if ($cells.Count -eq 0) { continue }
            $keys = @($cells.Keys | Sort-Object)
            for ($k = 0; $k -lt $keys.Count; $k++) {
                $txt = $cells[$keys[$k]]
                if ($txt -match '^No\.\s*:') {
                    for ($n = $k + 1; $n -lt $keys.Count; $n++) {
                        $cand = $cells[$keys[$n]]
                        if ($cand -and $cand -notmatch ':$') { $doNo = $cand; break }
                    }
                } elseif ($txt -match '^Date\s*:') {
                    for ($n = $k + 1; $n -lt $keys.Count; $n++) {
                        $cand = $cells[$keys[$n]]
                        if ($cand -and $cand -notmatch ':$') { $doDate = $cand; break }
                    }
                } elseif ($txt -match '^P/O Ref\.\s*:') {
                    for ($n = $k + 1; $n -lt $keys.Count; $n++) {
                        $cand = $cells[$keys[$n]]
                        if ($cand -and $cand -notmatch ':$') { $poRef = $cand; break }
                    }
                }
            }
        }

        if (-not [string]::IsNullOrWhiteSpace($poRef) -and -not [string]::IsNullOrWhiteSpace($doNo)) {
            $poKey = $poRef.Trim().ToUpper()
            if (-not $byPo.ContainsKey($poKey)) {
                $byPo[$poKey] = [ordered]@{
                    po_number = $poRef.Trim()
                    do_number = $doNo.Trim()
                    do_date   = $doDate.Trim()
                }
            }
        }
    }
    return @($byPo.Values)
}

# --- Parse Million Sales Invoice Export ---
function Parse-MillionInvData([string]$filePath) {
    $doc = New-Object System.Xml.XmlDocument
    $doc.Load($filePath)
    $ssNs = "urn:schemas-microsoft-com:office:spreadsheet"
    $nsmgr = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
    $nsmgr.AddNamespace("ss", $ssNs)

    $wsNodes = $doc.SelectNodes("//ss:Worksheet", $nsmgr)
    $byPo = [ordered]@{}

    foreach ($ws in $wsNodes) {
        $rows = $ws.SelectNodes(".//ss:Table/ss:Row", $nsmgr)
        $invNo = ""
        $invDate = ""
        $poRef = ""
        $billingLines = New-Object System.Collections.ArrayList

        $colNo = -1; $colCode = -1; $colDesc = -1; $colQty = -1; $colPrice = -1; $colAmt = -1
        $inItemsTable = $false
        $seenItemsTable = $false
        $taxableBase = $null
        $gstAmount = $null
        $subTotal = $null
        $grandTotal = $null
        $rawItems = New-Object System.Collections.ArrayList

        foreach ($row in $rows) {
            $cells = Get-SpreadsheetRowCells $row $ssNs
            if ($cells.Count -eq 0) { continue }
            $keys = @($cells.Keys | Sort-Object)
            $joined = (@($keys | ForEach-Object { $cells[$_] }) -join " | ")

            for ($k = 0; $k -lt $keys.Count; $k++) {
                $txt = $cells[$keys[$k]]
                if ($txt -match '^(Inv\s*)?No\.\s*:') {
                    for ($n = $k + 1; $n -lt $keys.Count; $n++) {
                        $cand = $cells[$keys[$n]]
                        if ($cand -and $cand -notmatch ':$') { $invNo = $cand; break }
                    }
                } elseif ($txt -match '^Date\s*:') {
                    for ($n = $k + 1; $n -lt $keys.Count; $n++) {
                        $cand = $cells[$keys[$n]]
                        if ($cand -and $cand -notmatch ':$') { $invDate = $cand; break }
                    }
                } elseif ($txt -match '^P/O Ref\.\s*:') {
                    for ($n = $k + 1; $n -lt $keys.Count; $n++) {
                        $cand = $cells[$keys[$n]]
                        if ($cand -and $cand -notmatch ':$') { $poRef = $cand; break }
                    }
                }
            }

            $hasNo = $false; $hasCode = $false; $hasDesc = $false; $hasAmt = $false
            foreach ($k in $keys) {
                $v = $cells[$k]
                if ($v -eq "No.") { $colNo = $k; $hasNo = $true }
                elseif ($v -eq "Code") { $colCode = $k; $hasCode = $true }
                elseif ($v -eq "Description") { $colDesc = $k; $hasDesc = $true }
                elseif ($v -eq "Qty") { $colQty = $k }
                elseif ($v -eq "Price") { $colPrice = $k }
                elseif ($v -like "Amount*") { $colAmt = $k; $hasAmt = $true }
            }
            if ($hasNo -and ($hasCode -or $hasDesc) -and $hasAmt) {
                $inItemsTable = $true
                $seenItemsTable = $true
                continue
            }

            if (-not $seenItemsTable) {
                foreach ($k in $keys) {
                    if ($k -lt 15) {
                        $val = $cells[$k]
                        if ($val -and $val -notmatch '^(Bill\s*To|Billing|Delivery\s*To|Tel|Fax|Attn|Attention|Ref|TAX INVOICE|Page|HSG GLOBAL|SALE OF|DELIVER)' -and $val -notmatch ':$') {
                            if (-not ($billingLines -contains $val)) {
                                [void]$billingLines.Add($val)
                            }
                        }
                    }
                }
            }

            if ($joined -match 'GST\s*9%\s*on\s*([\d,\.]+)') {
                $tbStr = $Matches[1] -replace ',', ''
                $tbVal = 0.0
                if ([double]::TryParse($tbStr, [ref]$tbVal)) { $taxableBase = [Math]::Round($tbVal, 2) }
                for ($n = $keys.Count - 1; $n -ge 0; $n--) {
                    $numStr = $cells[$keys[$n]] -replace ',', ''
                    $gv = 0.0
                    if ([double]::TryParse($numStr, [ref]$gv)) {
                        $gstAmount = [Math]::Round($gv, 2)
                        break
                    }
                }
                $inItemsTable = $false
                continue
            }

            if ($joined -match 'Sub\s*Total|Subtotal') {
                for ($n = $keys.Count - 1; $n -ge 0; $n--) {
                    $numStr = $cells[$keys[$n]] -replace ',', ''
                    $sv = 0.0
                    if ([double]::TryParse($numStr, [ref]$sv)) {
                        $subTotal = [Math]::Round($sv, 2)
                        break
                    }
                }
                $inItemsTable = $false
                continue
            }

            if ($joined -match 'Total Amount|Grand Total') {
                for ($n = $keys.Count - 1; $n -ge 0; $n--) {
                    $numStr = $cells[$keys[$n]] -replace ',', ''
                    $gtv = 0.0
                    if ([double]::TryParse($numStr, [ref]$gtv)) {
                        $grandTotal = [Math]::Round($gtv, 2)
                        break
                    }
                }
                $inItemsTable = $false
                continue
            }

            if ($inItemsTable -and $colNo -gt 0 -and $colAmt -gt 0) {
                $noVal = if ($cells.ContainsKey($colNo)) { $cells[$colNo] } else { "" }
                $codeVal = if ($colCode -gt 0 -and $cells.ContainsKey($colCode)) { $cells[$colCode] } else { "" }
                $descVal = if ($colDesc -gt 0 -and $cells.ContainsKey($colDesc)) { $cells[$colDesc] } else { "" }
                $qtyVal = if ($colQty -gt 0 -and $cells.ContainsKey($colQty)) { $cells[$colQty] } else { "" }
                $priceVal = if ($colPrice -gt 0 -and $cells.ContainsKey($colPrice)) { $cells[$colPrice] } else { "" }
                $amtVal = if ($cells.ContainsKey($colAmt)) { $cells[$colAmt] } else { "" }

                if ($noVal -match '^\d+$' -and ($codeVal -or $descVal)) {
                    $qNum = 0.0; $pNum = 0.0; $aNum = 0.0
                    [void][double]::TryParse(($qtyVal -replace ',', ''), [ref]$qNum)
                    [void][double]::TryParse(($priceVal -replace ',', ''), [ref]$pNum)
                    [void][double]::TryParse(($amtVal -replace ',', ''), [ref]$aNum)
                    [void]$rawItems.Add([ordered]@{
                        sku_code     = $codeVal
                        description  = $descVal
                        qty          = [Math]::Round($qNum, 4)
                        unit_price   = [Math]::Round($pNum, 4)
                        total_amount = [Math]::Round($aNum, 2)
                        tax_code     = "SR9"
                    })
                } elseif (-not $noVal -and $descVal -and $rawItems.Count -gt 0) {
                    $prev = $rawItems[$rawItems.Count - 1]
                    $prev.description = ($prev.description + " " + $descVal).Trim()
                }
            }
        }

        if (-not [string]::IsNullOrWhiteSpace($poRef) -and -not [string]::IsNullOrWhiteSpace($invNo)) {
            $poKey = $poRef.Trim().ToUpper()
            $calcSub = 0.0
            foreach ($it in $rawItems) { $calcSub += [double]$it.total_amount }
            if ($null -eq $subTotal) { $subTotal = [Math]::Round($calcSub, 2) }
            if ($null -eq $taxableBase) { $taxableBase = $subTotal }
            if ($null -eq $gstAmount) { $gstAmount = [Math]::Round($taxableBase * 0.09, 2) }
            if ($null -eq $grandTotal) { $grandTotal = [Math]::Round($subTotal + $gstAmount, 2) }

            $itemsWithTax = New-Object System.Collections.ArrayList
            foreach ($it in $rawItems) {
                $isZero = ($taxableBase -eq 0 -or $gstAmount -eq 0)
                if ($isZero) { $it.tax_code = "ZR" }
                [void]$itemsWithTax.Add($it)
            }

            if (-not $byPo.Contains($poKey)) {
                $byPo[$poKey] = [ordered]@{
                    po_number       = $poRef.Trim()
                    inv_number      = $invNo.Trim()
                    inv_date        = $invDate.Trim()
                    billing_address = ($billingLines -join ", ")
                    items           = @($itemsWithTax)
                    totals          = [ordered]@{
                        subtotal     = $subTotal
                        taxable_base = $taxableBase
                        gst_amount   = $gstAmount
                        grand_total  = $grandTotal
                    }
                }
            }
        }
    }
    return @($byPo.Values)
}

# --- Colors & Fonts ---
$cBg       = [System.Drawing.Color]::FromArgb(245, 247, 250)
$cCard     = [System.Drawing.Color]::White
$cBorder   = [System.Drawing.Color]::FromArgb(218, 224, 232)
$cPrimary  = [System.Drawing.Color]::FromArgb(11, 87, 208)
$cSuccess  = [System.Drawing.Color]::FromArgb(22, 163, 74)
$cDanger   = [System.Drawing.Color]::FromArgb(220, 38, 38)
$cWarning  = [System.Drawing.Color]::FromArgb(217, 119, 6)
$cText     = [System.Drawing.Color]::FromArgb(30, 41, 59)
$cMuted    = [System.Drawing.Color]::FromArgb(100, 116, 139)

$fTitle    = New-Object System.Drawing.Font("Segoe UI", 13, [System.Drawing.FontStyle]::Bold)
$fBold     = New-Object System.Drawing.Font("Segoe UI", 9.5, [System.Drawing.FontStyle]::Bold)
$fReg      = New-Object System.Drawing.Font("Segoe UI", 9.5)
$fSmall    = New-Object System.Drawing.Font("Segoe UI", 8.5)
$fMono     = New-Object System.Drawing.Font("Consolas", 9.5)

# --- Main Window ---
$form = New-Object System.Windows.Forms.Form
$form.Text = "Million Assistant"
$form.Size = New-Object System.Drawing.Size(960, 740)
$form.MinimumSize = New-Object System.Drawing.Size(860, 640)
$form.StartPosition = "CenterScreen"
if ($env:MILLION_ASSISTANT_EXE -and (Test-Path $env:MILLION_ASSISTANT_EXE)) {
    try {
        $form.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:MILLION_ASSISTANT_EXE)
    } catch {}
}
$form.BackColor = $cBg
$form.ForeColor = $cText
$form.Font = $fReg

# --- Header Bar ---
$pnlHeader = New-Object System.Windows.Forms.Panel
$pnlHeader.Dock = "Top"
$pnlHeader.Height = 52
$pnlHeader.BackColor = $cCard
$pnlHeader.BorderStyle = "FixedSingle"
$form.Controls.Add($pnlHeader)

$lblAppTitle = New-Object System.Windows.Forms.Label
$lblAppTitle.Text = "Million Assistant"
$lblAppTitle.Font = $fTitle
$lblAppTitle.ForeColor = $cPrimary
$lblAppTitle.Location = New-Object System.Drawing.Point(16, 13)
$lblAppTitle.AutoSize = $true
$pnlHeader.Controls.Add($lblAppTitle)

$lblHeaderSub = New-Object System.Windows.Forms.Label
$lblHeaderSub.Text = "Cloud Queue + Auto Sync + Sequence Runner (F12 to Stop)"
$lblHeaderSub.Font = $fSmall
$lblHeaderSub.ForeColor = $cMuted
$lblHeaderSub.Location = New-Object System.Drawing.Point(175, 18)
$lblHeaderSub.AutoSize = $true
$pnlHeader.Controls.Add($lblHeaderSub)

$chkTopMost = New-Object System.Windows.Forms.CheckBox
$chkTopMost.Text = "Always on Top"
$chkTopMost.Dock = "Right"
$chkTopMost.Width = 122
$chkTopMost.Font = $fReg
$chkTopMost.Add_CheckedChanged({ $form.TopMost = $chkTopMost.Checked })
$pnlHeader.Controls.Add($chkTopMost)

# --- Bottom Status Bar ---
$lblStatus = New-Object System.Windows.Forms.Label
$lblStatus.Text = "Ready. Press F12 anytime to stop autofill."
$lblStatus.Dock = "Bottom"
$lblStatus.Height = 26
$lblStatus.BackColor = $cCard
$lblStatus.ForeColor = $cMuted
$lblStatus.Font = $fSmall
$lblStatus.TextAlign = "MiddleLeft"
$lblStatus.Padding = New-Object System.Windows.Forms.Padding(12, 0, 12, 0)
$form.Controls.Add($lblStatus)

function Set-Status([string]$msg, $color = $cMuted) {
    $lblStatus.Text = $msg
    $lblStatus.ForeColor = $color
    [System.Windows.Forms.Application]::DoEvents()
}

# --- Main TabControl ---
$tabs = New-Object System.Windows.Forms.TabControl
$tabs.Dock = "Fill"
$tabs.Padding = New-Object System.Drawing.Point(14, 6)
$form.Controls.Add($tabs)
$tabs.BringToFront()

$tabQueue = New-Object System.Windows.Forms.TabPage
$tabQueue.Text = "Order Queue"
$tabQueue.BackColor = $cBg
$tabQueue.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabQueue)

$tabCloudSync = New-Object System.Windows.Forms.TabPage
$tabCloudSync.Text = "Cloud Sync"
$tabCloudSync.BackColor = $cBg
$tabCloudSync.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabCloudSync)

$tabBuilder = New-Object System.Windows.Forms.TabPage
$tabBuilder.Text = "Sequence Builder"
$tabBuilder.BackColor = $cBg
$tabBuilder.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabBuilder)

$tabSetting = New-Object System.Windows.Forms.TabPage
$tabSetting.Text = "Setting"
$tabSetting.BackColor = $cBg
$tabSetting.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabSetting)

$tabTutorial = New-Object System.Windows.Forms.TabPage
$tabTutorial.Text = "Tutorial"
$tabTutorial.BackColor = $cBg
$tabTutorial.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabTutorial)

# ==========================================================
# FLOATING TOP-RIGHT HUD OVERLAY
# ==========================================================
$hudForm = New-Object System.Windows.Forms.Form
$hudForm.FormBorderStyle = "None"
$hudForm.TopMost = $true
$hudForm.ShowInTaskbar = $false
$hudForm.StartPosition = "Manual"
$hudForm.Size = New-Object System.Drawing.Size(370, 150)
$hudForm.BackColor = [System.Drawing.Color]::FromArgb(18, 24, 38)
$hudForm.ForeColor = [System.Drawing.Color]::White
$hudForm.Opacity = 0.88

$hudBorder = New-Object System.Windows.Forms.Panel
$hudBorder.Dock = "Fill"
$hudBorder.Padding = New-Object System.Windows.Forms.Padding(12, 10, 12, 10)
$hudBorder.BackColor = [System.Drawing.Color]::FromArgb(18, 24, 38)
$hudForm.Controls.Add($hudBorder)

$lblHudTop = New-Object System.Windows.Forms.Label
$lblHudTop.Text = "MILLION ASSISTANT"
$lblHudTop.Location = New-Object System.Drawing.Point(12, 8)
$lblHudTop.Size = New-Object System.Drawing.Size(240, 18)
$lblHudTop.Font = New-Object System.Drawing.Font("Segoe UI", 8.5, [System.Drawing.FontStyle]::Bold)
$lblHudTop.ForeColor = [System.Drawing.Color]::FromArgb(96, 165, 250)
$hudBorder.Controls.Add($lblHudTop)

$lblHudStopHint = New-Object System.Windows.Forms.Label
$lblHudStopHint.Text = "[F12 to Stop]"
$lblHudStopHint.Location = New-Object System.Drawing.Point(254, 8)
$lblHudStopHint.Size = New-Object System.Drawing.Size(104, 18)
$lblHudStopHint.TextAlign = "TopRight"
$lblHudStopHint.Font = New-Object System.Drawing.Font("Segoe UI", 8.5, [System.Drawing.FontStyle]::Bold)
$lblHudStopHint.ForeColor = [System.Drawing.Color]::FromArgb(248, 113, 113)
$hudBorder.Controls.Add($lblHudStopHint)

$lblHudOrder = New-Object System.Windows.Forms.Label
$lblHudOrder.Text = "Ready"
$lblHudOrder.Location = New-Object System.Drawing.Point(12, 30)
$lblHudOrder.Size = New-Object System.Drawing.Size(346, 22)
$lblHudOrder.Font = New-Object System.Drawing.Font("Segoe UI", 10, [System.Drawing.FontStyle]::Bold)
$lblHudOrder.ForeColor = [System.Drawing.Color]::White
$hudBorder.Controls.Add($lblHudOrder)

$lblHudItem = New-Object System.Windows.Forms.Label
$lblHudItem.Text = ""
$lblHudItem.Location = New-Object System.Drawing.Point(12, 54)
$lblHudItem.Size = New-Object System.Drawing.Size(346, 20)
$lblHudItem.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$lblHudItem.ForeColor = [System.Drawing.Color]::FromArgb(134, 239, 172)
$hudBorder.Controls.Add($lblHudItem)

$lblHudStep = New-Object System.Windows.Forms.Label
$lblHudStep.Text = ""
$lblHudStep.Location = New-Object System.Drawing.Point(12, 76)
$lblHudStep.Size = New-Object System.Drawing.Size(346, 36)
$lblHudStep.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$lblHudStep.ForeColor = [System.Drawing.Color]::FromArgb(203, 213, 225)
$hudBorder.Controls.Add($lblHudStep)

$btnHudContinue = New-Object System.Windows.Forms.Button
$btnHudContinue.Text = "Continue"
$btnHudContinue.Location = New-Object System.Drawing.Point(12, 114)
$btnHudContinue.Size = New-Object System.Drawing.Size(165, 28)
$btnHudContinue.FlatStyle = "Flat"
$btnHudContinue.BackColor = $cSuccess
$btnHudContinue.ForeColor = [System.Drawing.Color]::White
$btnHudContinue.Font = $fBold
$btnHudContinue.FlatAppearance.BorderSize = 0
$btnHudContinue.Visible = $false
$btnHudContinue.Add_Click({
    $script:pauseAction = "continue"
    if ($script:hudTestActive) { Close-HudOverlay }
})
$hudBorder.Controls.Add($btnHudContinue)

$btnHudStop = New-Object System.Windows.Forms.Button
$btnHudStop.Text = "Stop"
$btnHudStop.Location = New-Object System.Drawing.Point(190, 114)
$btnHudStop.Size = New-Object System.Drawing.Size(168, 28)
$btnHudStop.FlatStyle = "Flat"
$btnHudStop.BackColor = $cDanger
$btnHudStop.ForeColor = [System.Drawing.Color]::White
$btnHudStop.Font = $fBold
$btnHudStop.FlatAppearance.BorderSize = 0
$btnHudStop.Visible = $false
$btnHudStop.Add_Click({
    $script:pauseAction = "stop"
    $script:cancelRequested = $true
    if ($script:hudTestActive) { Close-HudOverlay }
})
$hudBorder.Controls.Add($btnHudStop)

function Position-HudTopRight {
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $hudForm.Location = New-Object System.Drawing.Point(($wa.Right - $hudForm.Width - 16), ($wa.Top + 16))
}

function Show-HudOverlay([bool]$interactive = $false) {
    $opacityVal = [Math]::Min(100, [Math]::Max(20, [int]$numHudOpacity.Value))
    $hudForm.Opacity = $opacityVal / 100.0
    Position-HudTopRight
    $btnHudContinue.Visible = $interactive
    $btnHudStop.Visible = $interactive
    $hudForm.Height = if ($interactive) { 154 } else { 116 }
    if (-not $hudForm.Visible) { $hudForm.Show() }
    [Win32.KeyHelper]::SetHudClickThrough($hudForm.Handle, (-not $interactive))
    [System.Windows.Forms.Application]::DoEvents()
}

function Close-HudOverlay {
    $script:hudTestActive = $false
    $btnHudContinue.Visible = $false
    $btnHudStop.Visible = $false
    if ($hudForm.Visible) { $hudForm.Hide() }
    [System.Windows.Forms.Application]::DoEvents()
}

function Update-HudText([string]$orderTxt, [string]$itemTxt, [string]$stepTxt, $orderColor = $null) {
    $lblHudOrder.Text = $orderTxt
    if ($null -ne $orderColor) { $lblHudOrder.ForeColor = $orderColor } else { $lblHudOrder.ForeColor = [System.Drawing.Color]::White }
    $lblHudItem.Text = $itemTxt
    $lblHudStep.Text = $stepTxt
    [System.Windows.Forms.Application]::DoEvents()
}

# ==========================================================
# TAB 1: ORDER QUEUE + SEQUENCE SELECTOR + START RUN
# ==========================================================
$pnlQueueTop = New-Object System.Windows.Forms.Panel
$pnlQueueTop.Dock = "Top"
$pnlQueueTop.Height = 46
$pnlQueueTop.BackColor = $cBg
$tabQueue.Controls.Add($pnlQueueTop)

$btnRefreshApi = New-Object System.Windows.Forms.Button
$btnRefreshApi.Text = "Sync Queue"
$btnRefreshApi.Location = New-Object System.Drawing.Point(0, 6)
$btnRefreshApi.Size = New-Object System.Drawing.Size(112, 32)
$btnRefreshApi.FlatStyle = "Flat"
$btnRefreshApi.BackColor = $cPrimary
$btnRefreshApi.ForeColor = [System.Drawing.Color]::White
$btnRefreshApi.Font = $fBold
$btnRefreshApi.FlatAppearance.BorderSize = 0
$pnlQueueTop.Controls.Add($btnRefreshApi)

$btnClearData = New-Object System.Windows.Forms.Button
$btnClearData.Text = "Clear"
$btnClearData.Location = New-Object System.Drawing.Point(120, 6)
$btnClearData.Size = New-Object System.Drawing.Size(76, 32)
$btnClearData.FlatStyle = "Flat"
$btnClearData.BackColor = $cCard
$btnClearData.ForeColor = $cDanger
$btnClearData.FlatAppearance.BorderColor = $cBorder
$pnlQueueTop.Controls.Add($btnClearData)

$lblWatchFile = New-Object System.Windows.Forms.Label
$lblWatchFile.Text = "Waiting for Cloud Queue sync..."
$lblWatchFile.Location = New-Object System.Drawing.Point(210, 14)
$lblWatchFile.Size = New-Object System.Drawing.Size(680, 20)
$lblWatchFile.Anchor = "Top, Left, Right"
$lblWatchFile.Font = $fSmall
$lblWatchFile.ForeColor = $cMuted
$pnlQueueTop.Controls.Add($lblWatchFile)

# Bottom Run Panel inside Order Queue tab
$pnlQueueRun = New-Object System.Windows.Forms.Panel
$pnlQueueRun.Dock = "Bottom"
$pnlQueueRun.Height = 68
$pnlQueueRun.BackColor = $cCard
$pnlQueueRun.BorderStyle = "FixedSingle"
$tabQueue.Controls.Add($pnlQueueRun)

$pnlRunRight = New-Object System.Windows.Forms.Panel
$pnlRunRight.Dock = "Right"
$pnlRunRight.Width = 190
$pnlRunRight.Padding = New-Object System.Windows.Forms.Padding(10, 12, 12, 12)
$pnlRunRight.BackColor = $cCard
$pnlQueueRun.Controls.Add($pnlRunRight)

$btnStartRun = New-Object System.Windows.Forms.Button
$btnStartRun.Text = "START RUN"
$btnStartRun.Dock = "Fill"
$btnStartRun.FlatStyle = "Flat"
$btnStartRun.BackColor = $cPrimary
$btnStartRun.ForeColor = [System.Drawing.Color]::White
$btnStartRun.Font = $fBold
$btnStartRun.FlatAppearance.BorderSize = 0
$pnlRunRight.Controls.Add($btnStartRun)

$lblSeqRun = New-Object System.Windows.Forms.Label
$lblSeqRun.Text = "Sequence:"
$lblSeqRun.Location = New-Object System.Drawing.Point(12, 23)
$lblSeqRun.AutoSize = $true
$lblSeqRun.Font = $fBold
$pnlQueueRun.Controls.Add($lblSeqRun)

$cmbRunSequence = New-Object System.Windows.Forms.ComboBox
$cmbRunSequence.Location = New-Object System.Drawing.Point(86, 19)
$cmbRunSequence.Size = New-Object System.Drawing.Size(250, 26)
$cmbRunSequence.DropDownStyle = "DropDownList"
$cmbRunSequence.Font = $fReg
$pnlQueueRun.Controls.Add($cmbRunSequence)

$chkStartSelected = New-Object System.Windows.Forms.CheckBox
$chkStartSelected.Text = "Start from Selected Order"
$chkStartSelected.Location = New-Object System.Drawing.Point(350, 21)
$chkStartSelected.AutoSize = $true
$chkStartSelected.Font = $fReg
$pnlQueueRun.Controls.Add($chkStartSelected)

$lblRunF12 = New-Object System.Windows.Forms.Label
$lblRunF12.Text = "F12 to Stop"
$lblRunF12.Location = New-Object System.Drawing.Point(548, 24)
$lblRunF12.AutoSize = $true
$lblRunF12.Font = $fSmall
$lblRunF12.ForeColor = $cMuted
$pnlQueueRun.Controls.Add($lblRunF12)

$splitData = New-Object System.Windows.Forms.SplitContainer
$splitData.Dock = "Fill"
$splitData.Orientation = "Horizontal"
$splitData.SplitterDistance = 180
$tabQueue.Controls.Add($splitData)
$splitData.BringToFront()

$lvOrders = New-Object System.Windows.Forms.ListView
$lvOrders.Dock = "Fill"
$lvOrders.View = "Details"
$lvOrders.FullRowSelect = $true
$lvOrders.HideSelection = $false
$lvOrders.GridLines = $true
$lvOrders.BackColor = $cCard
$lvOrders.Font = $fReg
[void]$lvOrders.Columns.Add("#", 42)
[void]$lvOrders.Columns.Add("PO Number", 170)
[void]$lvOrders.Columns.Add("Customer", 480)
[void]$lvOrders.Columns.Add("Items", 90)
$splitData.Panel1.Controls.Add($lvOrders)

$lvItems = New-Object System.Windows.Forms.ListView
$lvItems.Dock = "Fill"
$lvItems.View = "Details"
$lvItems.FullRowSelect = $true
$lvItems.GridLines = $true
$lvItems.BackColor = $cCard
$lvItems.Font = $fReg
[void]$lvItems.Columns.Add("#", 40)
[void]$lvItems.Columns.Add("SKU", 130)
[void]$lvItems.Columns.Add("Description", 290)
[void]$lvItems.Columns.Add("Remark", 110)
[void]$lvItems.Columns.Add("Qty", 60)
[void]$lvItems.Columns.Add("Unit Price", 90)
[void]$lvItems.Columns.Add("Total", 90)
[void]$lvItems.Columns.Add("Tax", 60)
$splitData.Panel2.Controls.Add($lvItems)

function Refresh-ItemsForSelectedOrder {
    $lvItems.Items.Clear()
    if ($lvOrders.SelectedIndices.Count -eq 0) { return }
    $idx = $lvOrders.SelectedIndices[0]
    if ($idx -lt 0 -or $idx -ge $script:ordersList.Count) { return }
    $ord = $script:ordersList[$idx]
    $n = 0
    foreach ($it in @($ord.items)) {
        $n++
        $li = New-Object System.Windows.Forms.ListViewItem("$n")
        [void]$li.SubItems.Add("$($it.sku_code)")
        [void]$li.SubItems.Add("$($it.description)")
        [void]$li.SubItems.Add("$($it.remark)")
        [void]$li.SubItems.Add("$($it.qty)")
        [void]$li.SubItems.Add("$($it.amount_pcs)")
        [void]$li.SubItems.Add("$($it.total_amount)")
        [void]$li.SubItems.Add("$($it.tax_code)")
        [void]$lvItems.Items.Add($li)
    }
}

function Refresh-OrdersUI([int]$selectIdx = 0) {
    $lvOrders.Items.Clear()
    $idx = 0
    foreach ($ord in $script:ordersList) {
        $idx++
        $li = New-Object System.Windows.Forms.ListViewItem("$idx")
        [void]$li.SubItems.Add("$($ord.po_number)")
        [void]$li.SubItems.Add("$($ord.customer_name)")
        [void]$li.SubItems.Add("$(@($ord.items).Count)")
        [void]$lvOrders.Items.Add($li)
    }
    if ($lvOrders.Items.Count -gt 0) {
        $target = [Math]::Min([Math]::Max(0, $selectIdx), $lvOrders.Items.Count - 1)
        $lvOrders.Items[$target].Selected = $true
    } else {
        $lvItems.Items.Clear()
    }
}

$lvOrders.Add_SelectedIndexChanged({ Refresh-ItemsForSelectedOrder })

# ==========================================================
# TAB 2: CLOUD SYNC (DO + INV PREVIEWS)
# ==========================================================
$splitSync = New-Object System.Windows.Forms.SplitContainer
$splitSync.Dock = "Fill"
$splitSync.Orientation = "Vertical"
$splitSync.SplitterDistance = 440
$tabCloudSync.Controls.Add($splitSync)

# Left: Delivery Orders
$pnlDoHdr = New-Object System.Windows.Forms.Panel
$pnlDoHdr.Dock = "Top"
$pnlDoHdr.Height = 64
$pnlDoHdr.BackColor = $cCard
$pnlDoHdr.BorderStyle = "FixedSingle"
$splitSync.Panel1.Controls.Add($pnlDoHdr)

$pnlDoBtnWrap = New-Object System.Windows.Forms.Panel
$pnlDoBtnWrap.Dock = "Right"
$pnlDoBtnWrap.Width = 132
$pnlDoBtnWrap.Padding = New-Object System.Windows.Forms.Padding(8, 8, 10, 26)
$pnlDoBtnWrap.BackColor = $cCard
$pnlDoHdr.Controls.Add($pnlDoBtnWrap)

$btnSyncDoNow = New-Object System.Windows.Forms.Button
$btnSyncDoNow.Text = "Sync DO Now"
$btnSyncDoNow.Dock = "Fill"
$btnSyncDoNow.FlatStyle = "Flat"
$btnSyncDoNow.BackColor = $cPrimary
$btnSyncDoNow.ForeColor = [System.Drawing.Color]::White
$btnSyncDoNow.Font = $fBold
$btnSyncDoNow.FlatAppearance.BorderSize = 0
$pnlDoBtnWrap.Controls.Add($btnSyncDoNow)

$lblDoTitle = New-Object System.Windows.Forms.Label
$lblDoTitle.Text = "Delivery Orders (rptsdo1.xml -> Cloud)"
$lblDoTitle.Location = New-Object System.Drawing.Point(10, 8)
$lblDoTitle.AutoSize = $true
$lblDoTitle.Font = $fBold
$lblDoTitle.ForeColor = $cPrimary
$pnlDoHdr.Controls.Add($lblDoTitle)

$lblDoSyncInfo = New-Object System.Windows.Forms.Label
$lblDoSyncInfo.Text = "Waiting for Delivery Order export..."
$lblDoSyncInfo.Location = New-Object System.Drawing.Point(10, 38)
$lblDoSyncInfo.Size = New-Object System.Drawing.Size(410, 18)
$lblDoSyncInfo.Font = $fSmall
$lblDoSyncInfo.ForeColor = $cMuted
$pnlDoHdr.Controls.Add($lblDoSyncInfo)

$txtDoPreview = New-Object System.Windows.Forms.TextBox
$txtDoPreview.Multiline = $true
$txtDoPreview.ReadOnly = $true
$txtDoPreview.ScrollBars = "Both"
$txtDoPreview.Dock = "Fill"
$txtDoPreview.Font = $fMono
$txtDoPreview.BackColor = $cCard
$splitSync.Panel1.Controls.Add($txtDoPreview)
$txtDoPreview.BringToFront()

# Right: Sales Invoices
$pnlInvHdr = New-Object System.Windows.Forms.Panel
$pnlInvHdr.Dock = "Top"
$pnlInvHdr.Height = 64
$pnlInvHdr.BackColor = $cCard
$pnlInvHdr.BorderStyle = "FixedSingle"
$splitSync.Panel2.Controls.Add($pnlInvHdr)

$pnlInvBtnWrap = New-Object System.Windows.Forms.Panel
$pnlInvBtnWrap.Dock = "Right"
$pnlInvBtnWrap.Width = 132
$pnlInvBtnWrap.Padding = New-Object System.Windows.Forms.Padding(8, 8, 10, 26)
$pnlInvBtnWrap.BackColor = $cCard
$pnlInvHdr.Controls.Add($pnlInvBtnWrap)

$btnSyncInvNow = New-Object System.Windows.Forms.Button
$btnSyncInvNow.Text = "Sync INV Now"
$btnSyncInvNow.Dock = "Fill"
$btnSyncInvNow.FlatStyle = "Flat"
$btnSyncInvNow.BackColor = $cSuccess
$btnSyncInvNow.ForeColor = [System.Drawing.Color]::White
$btnSyncInvNow.Font = $fBold
$btnSyncInvNow.FlatAppearance.BorderSize = 0
$pnlInvBtnWrap.Controls.Add($btnSyncInvNow)

$lblInvTitle = New-Object System.Windows.Forms.Label
$lblInvTitle.Text = "Sales Invoices (rptsinv1_gst.xml -> Cloud)"
$lblInvTitle.Location = New-Object System.Drawing.Point(10, 8)
$lblInvTitle.AutoSize = $true
$lblInvTitle.Font = $fBold
$lblInvTitle.ForeColor = $cSuccess
$pnlInvHdr.Controls.Add($lblInvTitle)

$lblInvSyncInfo = New-Object System.Windows.Forms.Label
$lblInvSyncInfo.Text = "Waiting for Sales Invoice export..."
$lblInvSyncInfo.Location = New-Object System.Drawing.Point(10, 38)
$lblInvSyncInfo.Size = New-Object System.Drawing.Size(410, 18)
$lblInvSyncInfo.Font = $fSmall
$lblInvSyncInfo.ForeColor = $cMuted
$pnlInvHdr.Controls.Add($lblInvSyncInfo)

$txtInvPreview = New-Object System.Windows.Forms.TextBox
$txtInvPreview.Multiline = $true
$txtInvPreview.ReadOnly = $true
$txtInvPreview.ScrollBars = "Both"
$txtInvPreview.Dock = "Fill"
$txtInvPreview.Font = $fMono
$txtInvPreview.BackColor = $cCard
$splitSync.Panel2.Controls.Add($txtInvPreview)
$txtInvPreview.BringToFront()

function Sync-QueueFromApi([bool]$force = $false) {
    if ($script:isRunning -or $script:isPolling) { return }
    $script:isPolling = $true
    try {
        $resp = Invoke-RestMethod -Uri $script:queueApiUrl -Method Get -TimeoutSec 10
        $ordersArr = if ($resp -is [System.Array]) { $resp } elseif ($null -ne $resp -and $null -ne $resp.orders) { @($resp.orders) } elseif ($null -ne $resp -and $null -ne $resp.po_number) { @($resp) } else { @() }

        $serialized = ($ordersArr | ConvertTo-Json -Depth 6 -Compress)
        if ($force -or ($serialized -ne $script:lastQueueHash)) {
            $script:lastQueueHash = $serialized
            $script:ordersList.Clear()
            foreach ($entry in $ordersArr) {
                if ($null -ne $entry) { [void]$script:ordersList.Add($entry) }
            }
            Refresh-OrdersUI 0
            $timeNow = (Get-Date).ToString("HH:mm:ss")
            $lblWatchFile.Text = "Synced $($script:ordersList.Count) order(s) from Cloud at $timeNow"
            $lblWatchFile.ForeColor = $cSuccess
            Set-Status "Synced $($script:ordersList.Count) order(s) from Cloud." $cSuccess
        }
    } catch {
        if ($force) {
            Set-Status "Cloud queue sync failed: $($_.Exception.Message)" $cDanger
        }
        $lblWatchFile.ForeColor = $cDanger
    } finally {
        $script:isPolling = $false
    }
}

function Sync-DoToCloud([bool]$force = $false) {
    if ($script:isRunning) { return }
    if (-not (Test-Path $script:doXmlPath)) {
        if ($force) {
            $lblDoSyncInfo.Text = "Delivery Order export not found."
            $lblDoSyncInfo.ForeColor = $cDanger
        }
        return
    }
    try {
        $hashObj = Get-FileHash -Path $script:doXmlPath -Algorithm SHA256
        $newHash = $hashObj.Hash
        if (-not $force -and $newHash -eq $script:lastDoXmlHash) { return }

        $parsedDos = @(Parse-MillionDoData $script:doXmlPath)
        $payloadObj = [ordered]@{ entries = $parsedDos }
        $prettyPayload = $payloadObj | ConvertTo-Json -Depth 6
        $txtDoPreview.Text = $prettyPayload

        if ($parsedDos.Count -eq 0) {
            $lblDoSyncInfo.Text = "No Delivery Orders found."
            $lblDoSyncInfo.ForeColor = $cMuted
            return
        }

        $res = Invoke-RestMethod -Uri $script:doR2SyncUrl -Method Post -ContentType "application/json" -Body $prettyPayload -TimeoutSec 12
        $script:lastDoXmlHash = $newHash
        $timeNow = (Get-Date).ToString("HH:mm:ss")
        $autoInfo = if ($null -ne $res -and $res.auto_sync_enabled) { " | Auto-updated: $($res.auto_synced_count)" } else { "" }
        $lblDoSyncInfo.Text = "Synced $($parsedDos.Count) DO(s) at $timeNow$autoInfo"
        $lblDoSyncInfo.ForeColor = $cSuccess
        Set-Status "Synced $($parsedDos.Count) Delivery Order(s) to Cloud at $timeNow$autoInfo." $cSuccess
    } catch {
        $lblDoSyncInfo.Text = "Delivery Order sync error: $($_.Exception.Message)"
        $lblDoSyncInfo.ForeColor = $cDanger
    }
}

function Sync-InvToCloud([bool]$force = $false) {
    if ($script:isRunning) { return }
    if (-not (Test-Path $script:invXmlPath)) {
        if ($force) {
            $lblInvSyncInfo.Text = "Sales Invoice export not found."
            $lblInvSyncInfo.ForeColor = $cDanger
        }
        return
    }
    try {
        $hashObj = Get-FileHash -Path $script:invXmlPath -Algorithm SHA256
        $newHash = $hashObj.Hash
        if (-not $force -and $newHash -eq $script:lastInvXmlHash) { return }

        $parsedInvs = @(Parse-MillionInvData $script:invXmlPath)
        $payloadObj = [ordered]@{ entries = $parsedInvs }
        $prettyPayload = $payloadObj | ConvertTo-Json -Depth 8
        $txtInvPreview.Text = $prettyPayload

        if ($parsedInvs.Count -eq 0) {
            $lblInvSyncInfo.Text = "No Sales Invoices found."
            $lblInvSyncInfo.ForeColor = $cMuted
            return
        }

        $res = Invoke-RestMethod -Uri $script:invR2SyncUrl -Method Post -ContentType "application/json" -Body $prettyPayload -TimeoutSec 15
        $script:lastInvXmlHash = $newHash
        $timeNow = (Get-Date).ToString("HH:mm:ss")
        $autoInfo = if ($null -ne $res -and $res.auto_sync_enabled) { " | Auto-updated: $($res.auto_synced_count)" } else { "" }
        $lblInvSyncInfo.Text = "Synced $($parsedInvs.Count) INV(s) at $timeNow$autoInfo"
        $lblInvSyncInfo.ForeColor = $cSuccess
        Set-Status "Synced $($parsedInvs.Count) Sales Invoice(s) to Cloud at $timeNow$autoInfo." $cSuccess
    } catch {
        $lblInvSyncInfo.Text = "Sales Invoice sync error: $($_.Exception.Message)"
        $lblInvSyncInfo.ForeColor = $cDanger
    }
}

$btnRefreshApi.Add_Click({
    Set-Status "Syncing Order Queue from Cloud..." $cPrimary
    Sync-QueueFromApi $true
})
$btnSyncDoNow.Add_Click({
    Set-Status "Syncing Delivery Orders to Cloud..." $cPrimary
    Sync-DoToCloud $true
})
$btnSyncInvNow.Add_Click({
    Set-Status "Syncing Sales Invoices to Cloud..." $cSuccess
    Sync-InvToCloud $true
})
$btnClearData.Add_Click({
    $script:ordersList.Clear()
    $script:lastQueueHash = ""
    $lblWatchFile.Text = "Queue cleared (waiting for next sync)"
    $lblWatchFile.ForeColor = $cMuted
    Refresh-OrdersUI
    Set-Status "Orders cleared." $cMuted
})

# ==========================================================
# TAB 3: SEQUENCE BUILDER (.TXT MULTI-SEQUENCE + STEP EDITOR)
# ==========================================================
$pnlSeqBar = New-Object System.Windows.Forms.Panel
$pnlSeqBar.Dock = "Top"
$pnlSeqBar.Height = 46
$pnlSeqBar.BackColor = $cCard
$pnlSeqBar.BorderStyle = "FixedSingle"
$tabBuilder.Controls.Add($pnlSeqBar)

$lblSeqSel = New-Object System.Windows.Forms.Label
$lblSeqSel.Text = "Sequence (.txt):"
$lblSeqSel.Location = New-Object System.Drawing.Point(10, 14)
$lblSeqSel.AutoSize = $true
$lblSeqSel.Font = $fBold
$pnlSeqBar.Controls.Add($lblSeqSel)

$cmbBuilderSeq = New-Object System.Windows.Forms.ComboBox
$cmbBuilderSeq.Location = New-Object System.Drawing.Point(116, 10)
$cmbBuilderSeq.Size = New-Object System.Drawing.Size(240, 24)
$cmbBuilderSeq.DropDownStyle = "DropDownList"
$cmbBuilderSeq.Font = $fReg
$pnlSeqBar.Controls.Add($cmbBuilderSeq)

$btnSeqNew = New-Object System.Windows.Forms.Button
$btnSeqNew.Text = "New"
$btnSeqNew.Location = New-Object System.Drawing.Point(364, 9)
$btnSeqNew.Size = New-Object System.Drawing.Size(64, 26)
$btnSeqNew.FlatStyle = "Flat"; $btnSeqNew.BackColor = $cCard; $btnSeqNew.FlatAppearance.BorderColor = $cBorder
$pnlSeqBar.Controls.Add($btnSeqNew)

$btnSeqSave = New-Object System.Windows.Forms.Button
$btnSeqSave.Text = "Save"
$btnSeqSave.Location = New-Object System.Drawing.Point(434, 9)
$btnSeqSave.Size = New-Object System.Drawing.Size(68, 26)
$btnSeqSave.FlatStyle = "Flat"; $btnSeqSave.BackColor = $cPrimary; $btnSeqSave.ForeColor = [System.Drawing.Color]::White; $btnSeqSave.Font = $fBold; $btnSeqSave.FlatAppearance.BorderSize = 0
$pnlSeqBar.Controls.Add($btnSeqSave)

$btnSeqDelete = New-Object System.Windows.Forms.Button
$btnSeqDelete.Text = "Delete"
$btnSeqDelete.Location = New-Object System.Drawing.Point(508, 9)
$btnSeqDelete.Size = New-Object System.Drawing.Size(68, 26)
$btnSeqDelete.FlatStyle = "Flat"; $btnSeqDelete.BackColor = $cCard; $btnSeqDelete.ForeColor = $cDanger; $btnSeqDelete.FlatAppearance.BorderColor = $cBorder
$pnlSeqBar.Controls.Add($btnSeqDelete)

$btnSeqImport = New-Object System.Windows.Forms.Button
$btnSeqImport.Text = "Import .txt"
$btnSeqImport.Location = New-Object System.Drawing.Point(588, 9)
$btnSeqImport.Size = New-Object System.Drawing.Size(92, 26)
$btnSeqImport.FlatStyle = "Flat"; $btnSeqImport.BackColor = $cCard; $btnSeqImport.ForeColor = $cPrimary; $btnSeqImport.FlatAppearance.BorderColor = $cBorder
$pnlSeqBar.Controls.Add($btnSeqImport)

$btnSeqExport = New-Object System.Windows.Forms.Button
$btnSeqExport.Text = "Export .txt"
$btnSeqExport.Location = New-Object System.Drawing.Point(686, 9)
$btnSeqExport.Size = New-Object System.Drawing.Size(92, 26)
$btnSeqExport.FlatStyle = "Flat"; $btnSeqExport.BackColor = $cCard; $btnSeqExport.ForeColor = $cSuccess; $btnSeqExport.FlatAppearance.BorderColor = $cBorder
$pnlSeqBar.Controls.Add($btnSeqExport)

$btnSeqReset = New-Object System.Windows.Forms.Button
$btnSeqReset.Text = "Reset Default"
$btnSeqReset.Location = New-Object System.Drawing.Point(784, 9)
$btnSeqReset.Size = New-Object System.Drawing.Size(104, 26)
$btnSeqReset.FlatStyle = "Flat"; $btnSeqReset.BackColor = $cCard; $btnSeqReset.FlatAppearance.BorderColor = $cBorder
$pnlSeqBar.Controls.Add($btnSeqReset)

# Step Editor GroupBox
$grpStepEditor = New-Object System.Windows.Forms.GroupBox
$grpStepEditor.Text = "Step Editor (Select a step below to edit or add a new step)"
$grpStepEditor.Dock = "Top"
$grpStepEditor.Height = 114
$grpStepEditor.Font = $fBold
$grpStepEditor.BackColor = $cCard
$tabBuilder.Controls.Add($grpStepEditor)
$grpStepEditor.BringToFront()

$lblAction = New-Object System.Windows.Forms.Label
$lblAction.Text = "Action:"
$lblAction.Location = New-Object System.Drawing.Point(12, 26)
$lblAction.AutoSize = $true
$lblAction.Font = $fReg
$grpStepEditor.Controls.Add($lblAction)

$cmbAction = New-Object System.Windows.Forms.ComboBox
$cmbAction.Location = New-Object System.Drawing.Point(66, 22)
$cmbAction.Size = New-Object System.Drawing.Size(128, 24)
$cmbAction.DropDownStyle = "DropDownList"
$cmbAction.Font = $fReg
[void]$cmbAction.Items.AddRange(@("Key", "Field", "Type", "Click", "Double Click", "Pause", "Wait (ms)", "Loop Start", "Loop End"))
$cmbAction.SelectedIndex = 0
$grpStepEditor.Controls.Add($cmbAction)

$lblStepVal = New-Object System.Windows.Forms.Label
$lblStepVal.Text = "Value:"
$lblStepVal.Location = New-Object System.Drawing.Point(206, 26)
$lblStepVal.AutoSize = $true
$lblStepVal.Font = $fReg
$grpStepEditor.Controls.Add($lblStepVal)

$cmbKey = New-Object System.Windows.Forms.ComboBox
$cmbKey.Location = New-Object System.Drawing.Point(254, 22)
$cmbKey.Size = New-Object System.Drawing.Size(170, 24)
$cmbKey.DropDownStyle = "DropDownList"
$cmbKey.Font = $fReg
[void]$cmbKey.Items.AddRange(@("Tab", "Shift+Tab", "Ctrl+Tab", "Ctrl+Shift+Tab", "Enter", "Down", "Up", "Left", "Right", "Space", "Backspace", "Delete", "Home", "End", "F2", "F4", "Esc"))
$cmbKey.SelectedIndex = 0
$grpStepEditor.Controls.Add($cmbKey)

$cmbField = New-Object System.Windows.Forms.ComboBox
$cmbField.Location = New-Object System.Drawing.Point(254, 22)
$cmbField.Size = New-Object System.Drawing.Size(210, 24)
$cmbField.DropDownStyle = "DropDownList"
$cmbField.Font = $fReg
$cmbField.Visible = $false
[void]$cmbField.Items.AddRange(@("Customer", "Purchase Order Number", "Item: SKU", "Item: Description", "Item: Remark", "Item: Qty", "Item: Unit Amount", "Item: Total Amount", "Item: Tax Code"))
$cmbField.SelectedIndex = 0
$grpStepEditor.Controls.Add($cmbField)

$cmbLoop = New-Object System.Windows.Forms.ComboBox
$cmbLoop.Location = New-Object System.Drawing.Point(254, 22)
$cmbLoop.Size = New-Object System.Drawing.Size(140, 24)
$cmbLoop.DropDownStyle = "DropDownList"
$cmbLoop.Font = $fReg
$cmbLoop.Visible = $false
[void]$cmbLoop.Items.AddRange(@("Orders", "Items", "Repeat"))
$cmbLoop.SelectedIndex = 0
$grpStepEditor.Controls.Add($cmbLoop)

$txtStepVal = New-Object System.Windows.Forms.TextBox
$txtStepVal.Location = New-Object System.Drawing.Point(254, 22)
$txtStepVal.Size = New-Object System.Drawing.Size(260, 24)
$txtStepVal.Font = $fReg
$txtStepVal.Visible = $false
$grpStepEditor.Controls.Add($txtStepVal)

$lblRepeat = New-Object System.Windows.Forms.Label
$lblRepeat.Text = "Repeat:"
$lblRepeat.Location = New-Object System.Drawing.Point(434, 26)
$lblRepeat.AutoSize = $true
$lblRepeat.Font = $fReg
$grpStepEditor.Controls.Add($lblRepeat)

$numRepeat = New-Object System.Windows.Forms.NumericUpDown
$numRepeat.Location = New-Object System.Drawing.Point(488, 22)
$numRepeat.Size = New-Object System.Drawing.Size(58, 24)
$numRepeat.Minimum = 1; $numRepeat.Maximum = 100; $numRepeat.Value = 1
$numRepeat.Font = $fReg
$grpStepEditor.Controls.Add($numRepeat)

$lblClickX = New-Object System.Windows.Forms.Label
$lblClickX.Text = "X:"
$lblClickX.Location = New-Object System.Drawing.Point(524, 26)
$lblClickX.AutoSize = $true
$lblClickX.Font = $fReg
$lblClickX.Visible = $false
$grpStepEditor.Controls.Add($lblClickX)

$numClickX = New-Object System.Windows.Forms.NumericUpDown
$numClickX.Location = New-Object System.Drawing.Point(544, 22)
$numClickX.Size = New-Object System.Drawing.Size(68, 24)
$numClickX.Minimum = -4000; $numClickX.Maximum = 8000; $numClickX.Value = 0
$numClickX.Font = $fReg
$numClickX.Visible = $false
$grpStepEditor.Controls.Add($numClickX)

$lblClickY = New-Object System.Windows.Forms.Label
$lblClickY.Text = "Y:"
$lblClickY.Location = New-Object System.Drawing.Point(620, 26)
$lblClickY.AutoSize = $true
$lblClickY.Font = $fReg
$lblClickY.Visible = $false
$grpStepEditor.Controls.Add($lblClickY)

$numClickY = New-Object System.Windows.Forms.NumericUpDown
$numClickY.Location = New-Object System.Drawing.Point(640, 22)
$numClickY.Size = New-Object System.Drawing.Size(68, 24)
$numClickY.Minimum = -4000; $numClickY.Maximum = 8000; $numClickY.Value = 0
$numClickY.Font = $fReg
$numClickY.Visible = $false
$grpStepEditor.Controls.Add($numClickY)

$btnPickPoint = New-Object System.Windows.Forms.Button
$btnPickPoint.Text = "Pick Point (F8)"
$btnPickPoint.Location = New-Object System.Drawing.Point(718, 20)
$btnPickPoint.Size = New-Object System.Drawing.Size(120, 28)
$btnPickPoint.FlatStyle = "Flat"
$btnPickPoint.BackColor = $cWarning
$btnPickPoint.ForeColor = [System.Drawing.Color]::White
$btnPickPoint.Font = $fBold
$btnPickPoint.FlatAppearance.BorderSize = 0
$btnPickPoint.Visible = $false
$grpStepEditor.Controls.Add($btnPickPoint)

# Editor Action Buttons Row
$btnAddStep = New-Object System.Windows.Forms.Button
$btnAddStep.Text = "+ Add Step"
$btnAddStep.Location = New-Object System.Drawing.Point(12, 66)
$btnAddStep.Size = New-Object System.Drawing.Size(112, 32)
$btnAddStep.FlatStyle = "Flat"; $btnAddStep.BackColor = $cSuccess; $btnAddStep.ForeColor = [System.Drawing.Color]::White; $btnAddStep.Font = $fBold; $btnAddStep.FlatAppearance.BorderSize = 0
$grpStepEditor.Controls.Add($btnAddStep)

$btnUpdateStep = New-Object System.Windows.Forms.Button
$btnUpdateStep.Text = "Update Selected"
$btnUpdateStep.Location = New-Object System.Drawing.Point(132, 66)
$btnUpdateStep.Size = New-Object System.Drawing.Size(128, 32)
$btnUpdateStep.FlatStyle = "Flat"; $btnUpdateStep.BackColor = $cPrimary; $btnUpdateStep.ForeColor = [System.Drawing.Color]::White; $btnUpdateStep.Font = $fBold; $btnUpdateStep.FlatAppearance.BorderSize = 0
$grpStepEditor.Controls.Add($btnUpdateStep)

$btnMoveUp = New-Object System.Windows.Forms.Button
$btnMoveUp.Text = "Move Up"
$btnMoveUp.Location = New-Object System.Drawing.Point(272, 66)
$btnMoveUp.Size = New-Object System.Drawing.Size(88, 32)
$btnMoveUp.FlatStyle = "Flat"; $btnMoveUp.BackColor = $cCard; $btnMoveUp.FlatAppearance.BorderColor = $cBorder
$grpStepEditor.Controls.Add($btnMoveUp)

$btnMoveDown = New-Object System.Windows.Forms.Button
$btnMoveDown.Text = "Move Down"
$btnMoveDown.Location = New-Object System.Drawing.Point(366, 66)
$btnMoveDown.Size = New-Object System.Drawing.Size(96, 32)
$btnMoveDown.FlatStyle = "Flat"; $btnMoveDown.BackColor = $cCard; $btnMoveDown.FlatAppearance.BorderColor = $cBorder
$grpStepEditor.Controls.Add($btnMoveDown)

$btnRemoveStep = New-Object System.Windows.Forms.Button
$btnRemoveStep.Text = "Remove"
$btnRemoveStep.Location = New-Object System.Drawing.Point(474, 66)
$btnRemoveStep.Size = New-Object System.Drawing.Size(88, 32)
$btnRemoveStep.FlatStyle = "Flat"; $btnRemoveStep.BackColor = $cCard; $btnRemoveStep.ForeColor = $cDanger; $btnRemoveStep.FlatAppearance.BorderColor = $cBorder
$grpStepEditor.Controls.Add($btnRemoveStep)

$btnClearSteps = New-Object System.Windows.Forms.Button
$btnClearSteps.Text = "Clear All"
$btnClearSteps.Location = New-Object System.Drawing.Point(570, 66)
$btnClearSteps.Size = New-Object System.Drawing.Size(88, 32)
$btnClearSteps.FlatStyle = "Flat"; $btnClearSteps.BackColor = $cCard; $btnClearSteps.ForeColor = $cDanger; $btnClearSteps.FlatAppearance.BorderColor = $cBorder
$grpStepEditor.Controls.Add($btnClearSteps)

# Steps ListBox
$lbSteps = New-Object System.Windows.Forms.ListBox
$lbSteps.Dock = "Fill"
$lbSteps.Font = $fMono
$lbSteps.BackColor = $cCard
$lbSteps.IntegralHeight = $false
$tabBuilder.Controls.Add($lbSteps)
$lbSteps.BringToFront()

function Update-EditorVisibility {
    $act = "$($cmbAction.SelectedItem)"
    $cmbKey.Visible   = ($act -eq "Key")
    $cmbField.Visible = ($act -eq "Field")
    $cmbLoop.Visible  = ($act -eq "Loop Start")
    $txtStepVal.Visible = ($act -in @("Type", "Wait (ms)", "Pause", "Click", "Double Click"))
    $showRep = ($act -eq "Key") -or ($act -eq "Loop Start" -and "$($cmbLoop.SelectedItem)" -eq "Repeat")
    $lblRepeat.Visible = $showRep
    $numRepeat.Visible = $showRep

    $isClick = ($act -in @("Click", "Double Click"))
    $lblClickX.Visible = $isClick
    $numClickX.Visible = $isClick
    $lblClickY.Visible = $isClick
    $numClickY.Visible = $isClick
    $btnPickPoint.Visible = $isClick

    $lblStepVal.Visible = ($act -ne "Loop End")
    if ($act -eq "Click" -or $act -eq "Double Click") {
        $lblStepVal.Text = "Label:"
    } elseif ($act -eq "Pause") {
        $lblStepVal.Text = "Note:"
    } else {
        $lblStepVal.Text = "Value:"
    }
}

$cmbAction.Add_SelectedIndexChanged({ Update-EditorVisibility })
$cmbLoop.Add_SelectedIndexChanged({ Update-EditorVisibility })

function Render-StepsUI([int]$selectIdx = -1) {
    $lbSteps.BeginUpdate()
    $lbSteps.Items.Clear()
    $n = 0
    foreach ($st in $script:currentSteps) {
        $n++
        [void]$lbSteps.Items.Add((Format-StepDisplay $n $st))
    }
    $lbSteps.EndUpdate()
    if ($selectIdx -ge 0 -and $selectIdx -lt $lbSteps.Items.Count) {
        $lbSteps.SelectedIndex = $selectIdx
    }
}

function Populate-EditorFromStep($st) {
    if ($null -eq $st) { return }
    $idx = $cmbAction.Items.IndexOf($st.type)
    if ($idx -ge 0) { $cmbAction.SelectedIndex = $idx }
    Update-EditorVisibility
    switch ($st.type) {
        "Key" {
            $ki = $cmbKey.Items.IndexOf($st.value)
            if ($ki -ge 0) { $cmbKey.SelectedIndex = $ki }
            $numRepeat.Value = [Math]::Min(100, [Math]::Max(1, [int]$st.repeat))
        }
        "Field" {
            $fi = $cmbField.Items.IndexOf($st.value)
            if ($fi -ge 0) { $cmbField.SelectedIndex = $fi }
        }
        "Loop Start" {
            $li = $cmbLoop.Items.IndexOf($st.value)
            if ($li -ge 0) { $cmbLoop.SelectedIndex = $li }
            Update-EditorVisibility
            $numRepeat.Value = [Math]::Min(100, [Math]::Max(1, [int]$st.repeat))
        }
        "Click" {
            $txtStepVal.Text = "$($st.value)"
            $numClickX.Value = [Math]::Min(8000, [Math]::Max(-4000, [int]$st.x))
            $numClickY.Value = [Math]::Min(8000, [Math]::Max(-4000, [int]$st.y))
        }
        "Double Click" {
            $txtStepVal.Text = "$($st.value)"
            $numClickX.Value = [Math]::Min(8000, [Math]::Max(-4000, [int]$st.x))
            $numClickY.Value = [Math]::Min(8000, [Math]::Max(-4000, [int]$st.y))
        }
        default {
            $txtStepVal.Text = "$($st.value)"
        }
    }
}

function Read-StepFromEditor {
    $act = "$($cmbAction.SelectedItem)"
    switch ($act) {
        "Key"          { return New-StepObj "Key" "$($cmbKey.SelectedItem)" ([int]$numRepeat.Value) }
        "Field"        { return New-StepObj "Field" "$($cmbField.SelectedItem)" 1 }
        "Loop Start"   {
            $lv = "$($cmbLoop.SelectedItem)"
            $rep = if ($lv -eq "Repeat") { [int]$numRepeat.Value } else { 1 }
            return New-StepObj "Loop Start" $lv $rep
        }
        "Loop End"     { return New-StepObj "Loop End" "" 1 }
        "Click"        {
            $lbl = if ([string]::IsNullOrWhiteSpace($txtStepVal.Text)) { "Click Point" } else { $txtStepVal.Text.Trim() }
            return New-StepObj "Click" $lbl 1 ([int]$numClickX.Value) ([int]$numClickY.Value)
        }
        "Double Click" {
            $lbl = if ([string]::IsNullOrWhiteSpace($txtStepVal.Text)) { "Double Click Point" } else { $txtStepVal.Text.Trim() }
            return New-StepObj "Double Click" $lbl 1 ([int]$numClickX.Value) ([int]$numClickY.Value)
        }
        "Pause"        {
            $lbl = if ([string]::IsNullOrWhiteSpace($txtStepVal.Text)) { "Verify entries, then click Continue" } else { $txtStepVal.Text.Trim() }
            return New-StepObj "Pause" $lbl 1
        }
        "Wait (ms)"    {
            $w = 500; [void][int]::TryParse($txtStepVal.Text.Trim(), [ref]$w)
            return New-StepObj "Wait (ms)" "$w" 1
        }
        default        { return New-StepObj "Type" $txtStepVal.Text 1 }
    }
}

$lbSteps.Add_SelectedIndexChanged({
    $i = $lbSteps.SelectedIndex
    if ($i -ge 0 -and $i -lt $script:currentSteps.Count) {
        Populate-EditorFromStep $script:currentSteps[$i]
    }
})

$btnPickPoint.Add_Click({
    if ($script:isPickingPoint) { return }
    $script:isPickingPoint = $true
    $btnPickPoint.Text = "Hover & Press F8"
    $btnPickPoint.BackColor = $cDanger
    Set-Status "Hover mouse over target in Million and press F8 to capture (X, Y)..." $cWarning

    while ($script:isPickingPoint) {
        [System.Windows.Forms.Application]::DoEvents()
        $pos = [System.Windows.Forms.Cursor]::Position
        $numClickX.Value = [Math]::Min(8000, [Math]::Max(-4000, $pos.X))
        $numClickY.Value = [Math]::Min(8000, [Math]::Max(-4000, $pos.Y))
        if (Test-F8Pressed) {
            $script:isPickingPoint = $false
            Set-Status "Captured point ($($pos.X), $($pos.Y)) via F8!" $cSuccess
            break
        }
        if (Test-EscPressed -or (Test-F12Pressed)) {
            $script:isPickingPoint = $false
            Set-Status "Pick Point cancelled." $cMuted
            break
        }
        Start-Sleep -Milliseconds 30
    }
    $btnPickPoint.Text = "Pick Point (F8)"
    $btnPickPoint.BackColor = $cWarning
})

$btnAddStep.Add_Click({
    $st = Read-StepFromEditor
    $sel = $lbSteps.SelectedIndex
    if ($sel -ge 0 -and $sel -lt $script:currentSteps.Count) {
        $script:currentSteps.Insert($sel + 1, $st)
        Render-StepsUI ($sel + 1)
    } else {
        [void]$script:currentSteps.Add($st)
        Render-StepsUI ($script:currentSteps.Count - 1)
    }
})

$btnUpdateStep.Add_Click({
    $sel = $lbSteps.SelectedIndex
    if ($sel -lt 0 -or $sel -ge $script:currentSteps.Count) {
        Set-Status "Select a step in the list first to update it." $cWarning
        return
    }
    $script:currentSteps[$sel] = (Read-StepFromEditor)
    Render-StepsUI $sel
    Set-Status "Updated step #$($sel + 1)." $cSuccess
})

$btnMoveUp.Add_Click({
    $sel = $lbSteps.SelectedIndex
    if ($sel -le 0) { return }
    $tmp = $script:currentSteps[$sel]
    $script:currentSteps.RemoveAt($sel)
    $script:currentSteps.Insert($sel - 1, $tmp)
    Render-StepsUI ($sel - 1)
})

$btnMoveDown.Add_Click({
    $sel = $lbSteps.SelectedIndex
    if ($sel -lt 0 -or $sel -ge ($script:currentSteps.Count - 1)) { return }
    $tmp = $script:currentSteps[$sel]
    $script:currentSteps.RemoveAt($sel)
    $script:currentSteps.Insert($sel + 1, $tmp)
    Render-StepsUI ($sel + 1)
})

$btnRemoveStep.Add_Click({
    $sel = $lbSteps.SelectedIndex
    if ($sel -lt 0 -or $sel -ge $script:currentSteps.Count) { return }
    $script:currentSteps.RemoveAt($sel)
    $nextSel = if ($script:currentSteps.Count -gt 0) { [Math]::Min($sel, $script:currentSteps.Count - 1) } else { -1 }
    Render-StepsUI $nextSel
})

$btnClearSteps.Add_Click({
    $script:currentSteps.Clear()
    Render-StepsUI -1
    Set-Status "Sequence cleared." $cMuted
})

# --- Multi-Sequence .txt Helpers ---
function Refresh-SequenceDropdowns([string]$selectName = "") {
    $files = @(Get-ChildItem -Path $script:seqDir -Filter "*.txt" -ErrorAction SilentlyContinue | Sort-Object Name)
    if ($files.Count -eq 0) {
        $defTxt = Convert-StepsToTxt (Get-DefaultDoInvSteps)
        $defPath = Join-Path $script:seqDir "Default DO + INV Flow.txt"
        $defTxt | Set-Content -Path $defPath -Encoding ASCII
        $files = @(Get-ChildItem -Path $script:seqDir -Filter "*.txt" | Sort-Object Name)
    }

    $script:sequenceFiles.Clear()
    $cmbRunSequence.Items.Clear()
    $cmbBuilderSeq.Items.Clear()
    foreach ($f in $files) {
        $name = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
        [void]$script:sequenceFiles.Add($name)
        [void]$cmbRunSequence.Items.Add($name)
        [void]$cmbBuilderSeq.Items.Add($name)
    }

    $target = if (-not [string]::IsNullOrWhiteSpace($selectName) -and $script:sequenceFiles.Contains($selectName)) {
        $selectName
    } elseif ($script:sequenceFiles.Contains($script:activeSeqName)) {
        $script:activeSeqName
    } else {
        $script:sequenceFiles[0]
    }
    $script:activeSeqName = $target
    $cmbRunSequence.SelectedItem = $target
    $cmbBuilderSeq.SelectedItem = $target
}

function Load-SequenceByName([string]$seqName) {
    if ([string]::IsNullOrWhiteSpace($seqName)) { return }
    $path = Join-Path $script:seqDir "$seqName.txt"
    if (-not (Test-Path $path)) { return }
    $raw = Get-Content -Path $path -Raw -Encoding UTF8
    $parsed = Parse-TxtToSteps $raw
    $script:currentSteps.Clear()
    foreach ($st in $parsed) { [void]$script:currentSteps.Add($st) }
    $script:activeSeqName = $seqName
    if ($cmbRunSequence.SelectedItem -ne $seqName) { $cmbRunSequence.SelectedItem = $seqName }
    if ($cmbBuilderSeq.SelectedItem -ne $seqName) { $cmbBuilderSeq.SelectedItem = $seqName }
    Render-StepsUI 0
}

function Save-CurrentSequenceTxt {
    if ([string]::IsNullOrWhiteSpace($script:activeSeqName)) { return }
    $path = Join-Path $script:seqDir "$($script:activeSeqName).txt"
    $txt = Convert-StepsToTxt $script:currentSteps
    $txt | Set-Content -Path $path -Encoding ASCII
}

$script:syncingSeqSelect = $false
$cmbBuilderSeq.Add_SelectedIndexChanged({
    if ($script:syncingSeqSelect) { return }
    $script:syncingSeqSelect = $true
    Load-SequenceByName "$($cmbBuilderSeq.SelectedItem)"
    $script:syncingSeqSelect = $false
})
$cmbRunSequence.Add_SelectedIndexChanged({
    if ($script:syncingSeqSelect) { return }
    $script:syncingSeqSelect = $true
    Load-SequenceByName "$($cmbRunSequence.SelectedItem)"
    $script:syncingSeqSelect = $false
})

$btnSeqNew.Add_Click({
    $dlg = New-Object System.Windows.Forms.Form
    $dlg.Text = "New Sequence (.txt)"
    $dlg.Size = New-Object System.Drawing.Size(360, 150)
    $dlg.StartPosition = "CenterParent"
    $dlg.FormBorderStyle = "FixedDialog"
    $dlg.MaximizeBox = $false; $dlg.MinimizeBox = $false

    $lblN = New-Object System.Windows.Forms.Label; $lblN.Text = "Sequence Name:"; $lblN.Location = New-Object System.Drawing.Point(14, 16); $lblN.AutoSize = $true
    $txtN = New-Object System.Windows.Forms.TextBox; $txtN.Location = New-Object System.Drawing.Point(14, 38); $txtN.Size = New-Object System.Drawing.Size(316, 24); $txtN.Text = "New Sequence"
    $btnOk = New-Object System.Windows.Forms.Button; $btnOk.Text = "Create"; $btnOk.Location = New-Object System.Drawing.Point(160, 74); $btnOk.Size = New-Object System.Drawing.Size(80, 28); $btnOk.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $btnCa = New-Object System.Windows.Forms.Button; $btnCa.Text = "Cancel"; $btnCa.Location = New-Object System.Drawing.Point(250, 74); $btnCa.Size = New-Object System.Drawing.Size(80, 28); $btnCa.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $dlg.Controls.AddRange(@($lblN, $txtN, $btnOk, $btnCa))
    $dlg.AcceptButton = $btnOk; $dlg.CancelButton = $btnCa

    if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) {
        $clean = ($txtN.Text.Trim() -replace '[\\/:*?"<>|]', '_')
        if (-not [string]::IsNullOrWhiteSpace($clean)) {
            $newPath = Join-Path $script:seqDir "$clean.txt"
            (Convert-StepsToTxt (Get-DefaultDoInvSteps)) | Set-Content -Path $newPath -Encoding ASCII
            $script:syncingSeqSelect = $true
            Refresh-SequenceDropdowns $clean
            Load-SequenceByName $clean
            $script:syncingSeqSelect = $false
            Set-Status "Created sequence '$clean.txt'." $cSuccess
        }
    }
})

$btnSeqSave.Add_Click({
    Save-CurrentSequenceTxt
    Set-Status "Saved sequence '$($script:activeSeqName).txt'." $cSuccess
})

$btnSeqDelete.Add_Click({
    if ($script:sequenceFiles.Count -le 1) {
        Set-Status "Cannot delete the last remaining sequence." $cWarning
        return
    }
    $path = Join-Path $script:seqDir "$($script:activeSeqName).txt"
    if (Test-Path $path) { Remove-Item $path -Force }
    $script:syncingSeqSelect = $true
    Refresh-SequenceDropdowns ""
    Load-SequenceByName $script:activeSeqName
    $script:syncingSeqSelect = $false
    Set-Status "Sequence deleted." $cMuted
})

$btnSeqImport.Add_Click({
    $ofd = New-Object System.Windows.Forms.OpenFileDialog
    $ofd.Filter = "Text Sequence (*.txt)|*.txt|All files (*.*)|*.*"
    if ($ofd.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        $raw = Get-Content -Path $ofd.FileName -Raw -Encoding UTF8
        $parsed = Parse-TxtToSteps $raw
        if ($parsed.Count -eq 0) {
            Set-Status "No valid steps found in selected .txt file." $cDanger
            return
        }
        $name = [System.IO.Path]::GetFileNameWithoutExtension($ofd.FileName)
        $destPath = Join-Path $script:seqDir "$name.txt"
        (Convert-StepsToTxt $parsed) | Set-Content -Path $destPath -Encoding ASCII
        $script:syncingSeqSelect = $true
        Refresh-SequenceDropdowns $name
        Load-SequenceByName $name
        $script:syncingSeqSelect = $false
        Set-Status "Imported '$name.txt' ($($parsed.Count) steps)." $cSuccess
    }
})

$btnSeqExport.Add_Click({
    $sfd = New-Object System.Windows.Forms.SaveFileDialog
    $sfd.Filter = "Text Sequence (*.txt)|*.txt"
    $sfd.FileName = "$($script:activeSeqName).txt"
    if ($sfd.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        (Convert-StepsToTxt $script:currentSteps) | Set-Content -Path $sfd.FileName -Encoding ASCII
        Set-Status "Exported sequence to $($sfd.FileName)" $cSuccess
    }
})

$btnSeqReset.Add_Click({
    $script:currentSteps.Clear()
    foreach ($st in (Get-DefaultDoInvSteps)) { [void]$script:currentSteps.Add($st) }
    Save-CurrentSequenceTxt
    Render-StepsUI 0
    Set-Status "Reset '$($script:activeSeqName)' to default steps." $cPrimary
})

# ==========================================================
# TAB 4: SETTING (GENERAL, HUD TRANSPARENCY, TEST HUD)
# ==========================================================
$grpGeneral = New-Object System.Windows.Forms.GroupBox
$grpGeneral.Text = "General & Cloud Sync Settings"
$grpGeneral.Location = New-Object System.Drawing.Point(12, 12)
$grpGeneral.Size = New-Object System.Drawing.Size(890, 120)
$grpGeneral.Anchor = "Top, Left, Right"
$grpGeneral.Font = $fBold
$grpGeneral.BackColor = $cCard
$tabSetting.Controls.Add($grpGeneral)

$lblDelay = New-Object System.Windows.Forms.Label; $lblDelay.Text = "Key Delay (ms):"; $lblDelay.Location = New-Object System.Drawing.Point(16, 32); $lblDelay.AutoSize = $true; $lblDelay.Font = $fReg; $grpGeneral.Controls.Add($lblDelay)
$numDelay = New-Object System.Windows.Forms.NumericUpDown
$numDelay.Location = New-Object System.Drawing.Point(122, 29); $numDelay.Size = New-Object System.Drawing.Size(70, 24); $numDelay.Font = $fReg
$numDelay.Minimum = 50; $numDelay.Maximum = 2000; $numDelay.Increment = 50; $numDelay.Value = 150
$grpGeneral.Controls.Add($numDelay)

$lblCd = New-Object System.Windows.Forms.Label; $lblCd.Text = "Start Wait (s):"; $lblCd.Location = New-Object System.Drawing.Point(214, 32); $lblCd.AutoSize = $true; $lblCd.Font = $fReg; $grpGeneral.Controls.Add($lblCd)
$numCountdown = New-Object System.Windows.Forms.NumericUpDown
$numCountdown.Location = New-Object System.Drawing.Point(306, 29); $numCountdown.Size = New-Object System.Drawing.Size(58, 24); $numCountdown.Font = $fReg
$numCountdown.Minimum = 1; $numCountdown.Maximum = 15; $numCountdown.Value = 3
$grpGeneral.Controls.Add($numCountdown)

$chkAutoWatch = New-Object System.Windows.Forms.CheckBox
$chkAutoWatch.Text = "Auto Watch Cloud Queue"; $chkAutoWatch.Checked = $true; $chkAutoWatch.AutoSize = $true
$chkAutoWatch.Location = New-Object System.Drawing.Point(390, 31); $chkAutoWatch.Font = $fReg
$grpGeneral.Controls.Add($chkAutoWatch)

$lblWatchSec = New-Object System.Windows.Forms.Label; $lblWatchSec.Text = "Every (s):"; $lblWatchSec.Location = New-Object System.Drawing.Point(578, 32); $lblWatchSec.AutoSize = $true; $lblWatchSec.Font = $fReg; $grpGeneral.Controls.Add($lblWatchSec)
$numWatchSec = New-Object System.Windows.Forms.NumericUpDown
$numWatchSec.Location = New-Object System.Drawing.Point(644, 29); $numWatchSec.Size = New-Object System.Drawing.Size(60, 24); $numWatchSec.Font = $fReg
$numWatchSec.Minimum = 2; $numWatchSec.Maximum = 300; $numWatchSec.Value = 5
$grpGeneral.Controls.Add($numWatchSec)

$chkAutoSync = New-Object System.Windows.Forms.CheckBox
$chkAutoSync.Text = "Auto Sync Delivery Orders & Invoices to Cloud"; $chkAutoSync.Checked = $true; $chkAutoSync.AutoSize = $true
$chkAutoSync.Location = New-Object System.Drawing.Point(16, 74); $chkAutoSync.Font = $fReg
$grpGeneral.Controls.Add($chkAutoSync)

$chkFocusGuard = New-Object System.Windows.Forms.CheckBox
$chkFocusGuard.Text = "Pause automatically if Million window loses focus"; $chkFocusGuard.Checked = $true; $chkFocusGuard.AutoSize = $true
$chkFocusGuard.Location = New-Object System.Drawing.Point(306, 74); $chkFocusGuard.Font = $fReg
$grpGeneral.Controls.Add($chkFocusGuard)

# HUD Settings GroupBox
$grpHud = New-Object System.Windows.Forms.GroupBox
$grpHud.Text = "Floating HUD Overlay Settings"
$grpHud.Location = New-Object System.Drawing.Point(12, 148)
$grpHud.Size = New-Object System.Drawing.Size(890, 110)
$grpHud.Anchor = "Top, Left, Right"
$grpHud.Font = $fBold
$grpHud.BackColor = $cCard
$tabSetting.Controls.Add($grpHud)

$lblHudOpacity = New-Object System.Windows.Forms.Label
$lblHudOpacity.Text = "HUD Opacity (%):"
$lblHudOpacity.Location = New-Object System.Drawing.Point(16, 36)
$lblHudOpacity.AutoSize = $true
$lblHudOpacity.Font = $fReg
$grpHud.Controls.Add($lblHudOpacity)

$numHudOpacity = New-Object System.Windows.Forms.NumericUpDown
$numHudOpacity.Location = New-Object System.Drawing.Point(132, 33)
$numHudOpacity.Size = New-Object System.Drawing.Size(68, 24)
$numHudOpacity.Minimum = 20; $numHudOpacity.Maximum = 100; $numHudOpacity.Increment = 5; $numHudOpacity.Value = 88
$numHudOpacity.Font = $fReg
$grpHud.Controls.Add($numHudOpacity)

$btnTestHud = New-Object System.Windows.Forms.Button
$btnTestHud.Text = "Test Display HUD"
$btnTestHud.Location = New-Object System.Drawing.Point(224, 30)
$btnTestHud.Size = New-Object System.Drawing.Size(150, 32)
$btnTestHud.FlatStyle = "Flat"; $btnTestHud.BackColor = $cPrimary; $btnTestHud.ForeColor = [System.Drawing.Color]::White; $btnTestHud.Font = $fBold; $btnTestHud.FlatAppearance.BorderSize = 0
$grpHud.Controls.Add($btnTestHud)

$lblHudHintSet = New-Object System.Windows.Forms.Label
$lblHudHintSet.Text = "Click 'Test Display HUD' to preview top-right overlay transparency and interactive Continue/Stop buttons."
$lblHudHintSet.Location = New-Object System.Drawing.Point(16, 74)
$lblHudHintSet.AutoSize = $true
$lblHudHintSet.Font = $fSmall
$lblHudHintSet.ForeColor = $cMuted
$grpHud.Controls.Add($lblHudHintSet)

$btnTestHud.Add_Click({
    if ($script:hudTestActive) {
        Close-HudOverlay
        $btnTestHud.Text = "Test Display HUD"
        return
    }
    $script:hudTestActive = $true
    $btnTestHud.Text = "Hide Test HUD"
    Update-HudText "Order 1/3 | PO-TEST-001 | NTUC FAIRPRICE" "Item 2/5 | SKU-1001 | Qty: 10" "Preview: Click Continue or Stop to close HUD"
    Show-HudOverlay $true
})

# Paths Info GroupBox
$grpPaths = New-Object System.Windows.Forms.GroupBox
$grpPaths.Text = "Configured Paths & Endpoints"
$grpPaths.Location = New-Object System.Drawing.Point(12, 274)
$grpPaths.Size = New-Object System.Drawing.Size(890, 145)
$grpPaths.Anchor = "Top, Left, Right"
$grpPaths.Font = $fBold
$grpPaths.BackColor = $cCard
$tabSetting.Controls.Add($grpPaths)

$txtPathsInfo = New-Object System.Windows.Forms.TextBox
$txtPathsInfo.Multiline = $true
$txtPathsInfo.ReadOnly = $true
$txtPathsInfo.Location = New-Object System.Drawing.Point(14, 24)
$txtPathsInfo.Size = New-Object System.Drawing.Size(860, 108)
$txtPathsInfo.Anchor = "Top, Left, Right"
$txtPathsInfo.Font = $fMono
$txtPathsInfo.BackColor = $cBg
$txtPathsInfo.Text = "Sequences Folder : $($script:seqDir)`r`nQueue API        : $($script:queueApiUrl)`r`nDO XML Export    : $($script:doXmlPath)`r`nINV XML Export   : $($script:invXmlPath)"
$grpPaths.Controls.Add($txtPathsInfo)

function Save-AppSettings {
    $obj = [ordered]@{
        key_delay_ms       = [int]$numDelay.Value
        countdown_sec      = [int]$numCountdown.Value
        autowatch_enabled  = [bool]$chkAutoWatch.Checked
        autowatch_sec      = [int]$numWatchSec.Value
        autowatch_sync     = [bool]$chkAutoSync.Checked
        focus_guard        = [bool]$chkFocusGuard.Checked
        hud_opacity        = [int]$numHudOpacity.Value
        active_sequence    = $script:activeSeqName
    }
    $obj | ConvertTo-Json -Depth 4 | Set-Content -Path $script:settingsPath -Encoding ASCII
}

function Load-AppSettings {
    if (-not (Test-Path $script:settingsPath)) { return }
    try {
        $raw = Get-Content -Path $script:settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $raw.key_delay_ms)      { $numDelay.Value = [Math]::Min(2000, [Math]::Max(50, [int]$raw.key_delay_ms)) }
        if ($null -ne $raw.countdown_sec)     { $numCountdown.Value = [Math]::Min(15, [Math]::Max(1, [int]$raw.countdown_sec)) }
        if ($null -ne $raw.autowatch_enabled) { $chkAutoWatch.Checked = [bool]$raw.autowatch_enabled }
        if ($null -ne $raw.autowatch_sec)     { $numWatchSec.Value = [Math]::Min(300, [Math]::Max(2, [int]$raw.autowatch_sec)) }
        if ($null -ne $raw.autowatch_sync)    { $chkAutoSync.Checked = [bool]$raw.autowatch_sync }
        if ($null -ne $raw.focus_guard)       { $chkFocusGuard.Checked = [bool]$raw.focus_guard }
        if ($null -ne $raw.hud_opacity)       { $numHudOpacity.Value = [Math]::Min(100, [Math]::Max(20, [int]$raw.hud_opacity)) }
        if (-not [string]::IsNullOrWhiteSpace($raw.active_sequence)) { $script:activeSeqName = "$($raw.active_sequence)" }
    } catch { }
}

$numWatchSec.Add_ValueChanged({
    $watchTimer.Interval = ([int]$numWatchSec.Value) * 1000
})

# ==========================================================
# TAB 5: TUTORIAL
# ==========================================================
$txtTutorial = New-Object System.Windows.Forms.TextBox
$txtTutorial.Multiline = $true
$txtTutorial.ReadOnly = $true
$txtTutorial.ScrollBars = "Vertical"
$txtTutorial.Dock = "Fill"
$txtTutorial.Font = $fReg
$txtTutorial.BackColor = $cCard
$txtTutorial.Text = @"
MILLION ASSISTANT - QUICK GUIDE

1. EMERGENCY STOP KEY: F12
   - Press F12 anytime to immediately stop autofill.
   - Because F12 is the stop key, you can safely use ESC inside your sequences to close Million windows.

2. ORDER QUEUE & START RUN
   - Open the Order Queue tab to view pending B2B orders synced from Cloud.
   - Choose which .txt sequence to run from the Sequence dropdown at the bottom.
   - Optional: Select an order row and tick "Start from Selected Order" to resume mid-batch.
   - Click START RUN. The main window minimizes automatically and a semi-transparent HUD appears in the top-right corner (click-through so it never steals focus).

3. PAUSE (CHECKPOINT) & FOCUS PROTECTION
   - Add a "Pause" step anywhere in your sequence (for example between DO and INV).
   - When reached, the HUD becomes clickable with Continue and Stop buttons.
   - If Million Accounting loses window focus while running, the HUD pauses automatically with a warning so stray keystrokes never hit another app.

4. CLICK / DOUBLE CLICK WITH F8 PICK POINT
   - In Sequence Builder, select "Click" or "Double Click".
   - Click "Pick Point (F8)", hover your mouse over the target button in Million, and press F8 to capture exact (X, Y) coordinates without clicking.

5. EASY .TXT SEQUENCE FORMAT (Import / Export)
   Example:
     Key : Ctrl+Tab * 2
     Type : HSG
     Field : Item: Tax Code
     Click : Save Button (500, 300)
     Double Click : Open Row (420, 260)
     Pause : Verify all DOs, then click Continue to Generate INV
     Key : Esc

6. CLOUD SYNC
   - Watches rptsdo1.xml and rptsinv1_gst.xml and syncs Delivery Orders and Invoices to Cloud automatically.
"@
$tabTutorial.Controls.Add($txtTutorial)

# ==========================================================
# AUTO-WATCH TIMER
# ==========================================================
$watchTimer = New-Object System.Windows.Forms.Timer
$watchTimer.Interval = 5000
$watchTimer.Add_Tick({
    if (-not $script:isRunning -and -not $script:isPickingPoint) {
        if ($chkAutoWatch.Checked) { Sync-QueueFromApi $false }
        if ($chkAutoSync.Checked) {
            Sync-DoToCloud $false
            Sync-InvToCloud $false
        }
    }
})

# ==========================================================
# EXECUTION ENGINE (UNIFIED SEQUENCE + HUD + PAUSE + CLICK)
# ==========================================================
function Wait-ForHudPause([string]$message, [string]$orderTxt = "PAUSED", [string]$itemTxt = "") {
    $script:pauseAction = ""
    Update-HudText $orderTxt $itemTxt $message ([System.Drawing.Color]::FromArgb(250, 204, 21))
    Show-HudOverlay $true

    while ($script:pauseAction -eq "") {
        [System.Windows.Forms.Application]::DoEvents()
        if ($script:cancelRequested -or (Test-F12Pressed)) {
            $script:cancelRequested = $true
            $script:pauseAction = "stop"
            break
        }
        Start-Sleep -Milliseconds 30
    }

    if ($script:pauseAction -eq "stop" -or $script:cancelRequested) {
        return $false
    }

    $cdSec = [int]$numCountdown.Value
    Show-HudOverlay $false
    for ($s = $cdSec; $s -ge 1; $s--) {
        Update-HudText "Resuming in $s sec..." "Click Million Window" $message ([System.Drawing.Color]::FromArgb(96, 165, 250))
        if (-not (Wait-Responsive 1000)) { return $false }
    }
    return $true
}

function Ensure-MillionWindowFocus([string]$orderTxt, [string]$itemTxt) {
    if (-not $chkFocusGuard.Checked) { return $true }
    $fg = [Win32.KeyHelper]::GetForegroundWindow()
    if ($fg -eq [IntPtr]::Zero -or $fg -eq $form.Handle -or $fg -eq $hudForm.Handle) {
        $ok = Wait-ForHudPause "Focus lost! Click back into Million and press Continue" $orderTxt $itemTxt
        if ($ok) {
            $newFg = [Win32.KeyHelper]::GetForegroundWindow()
            $script:targetHwnd = $newFg
            $script:targetPid  = [Win32.KeyHelper]::GetWindowProcessId($newFg)
        }
        return $ok
    }
    $fgPid = [Win32.KeyHelper]::GetWindowProcessId($fg)
    if ($script:targetPid -ne 0 -and $fgPid -ne $script:targetPid) {
        $title = [Win32.KeyHelper]::GetActiveWindowTitle()
        if ($title -notmatch '(?i)Million') {
            $ok = Wait-ForHudPause "Focus lost! Click back into Million and press Continue" $orderTxt $itemTxt
            if ($ok) {
                $newFg = [Win32.KeyHelper]::GetForegroundWindow()
                $script:targetHwnd = $newFg
                $script:targetPid  = [Win32.KeyHelper]::GetWindowProcessId($newFg)
            }
            return $ok
        }
    }
    return $true
}

function Find-MatchingLoopEnd($listArr, [int]$startIdx) {
    $depth = 0
    for ($k = $startIdx; $k -lt $listArr.Count; $k++) {
        if ($listArr[$k].type -eq "Loop Start") { $depth++ }
        elseif ($listArr[$k].type -eq "Loop End") {
            $depth--
            if ($depth -eq 0) { return $k }
        }
    }
    return -1
}

function Execute-Block($listArr, [int]$fromIdx, [int]$toIdx, $orderData, $itemData, [int]$delayMs, [int]$startOrderIdx = 0, [string]$hudOrder = "", [string]$hudItem = "") {
    $i = $fromIdx
    while ($i -le $toIdx) {
        if ($script:cancelRequested -or (Test-F12Pressed)) {
            $script:cancelRequested = $true
            return $false
        }
        $st = $listArr[$i]

        if ($st.type -eq "Loop Start") {
            $endIdx = Find-MatchingLoopEnd $listArr $i
            if ($endIdx -lt 0 -or $endIdx -gt $toIdx) {
                Set-Status "Error: Loop Start at step #$($i + 1) has no matching Loop End." $cDanger
                $script:cancelRequested = $true
                return $false
            }
            if ($st.value -eq "Orders") {
                $totalOrders = $script:ordersList.Count
                for ($oIdx = $startOrderIdx; $oIdx -lt $totalOrders; $oIdx++) {
                    $ord = $script:ordersList[$oIdx]
                    $oTxt = "Order $($oIdx + 1)/$totalOrders | $($ord.po_number) | $($ord.customer_name)"
                    Update-HudText $oTxt "" "Running order..."
                    if (-not (Execute-Block $listArr ($i + 1) ($endIdx - 1) $ord $null $delayMs 0 $oTxt "")) { return $false }
                }
            } elseif ($st.value -eq "Items") {
                if ($null -ne $orderData -and $null -ne $orderData.items) {
                    $itArr = @($orderData.items)
                    $itNum = 0
                    foreach ($it in $itArr) {
                        $itNum++
                        $iTxt = "Item $itNum/$($itArr.Count) | $($it.sku_code) | Qty: $($it.qty)"
                        Update-HudText $hudOrder $iTxt "Processing item..."
                        if (-not (Execute-Block $listArr ($i + 1) ($endIdx - 1) $orderData $it $delayMs 0 $hudOrder $iTxt)) { return $false }
                    }
                }
            } elseif ($st.value -eq "Repeat") {
                for ($r = 1; $r -le [int]$st.repeat; $r++) {
                    if (-not (Execute-Block $listArr ($i + 1) ($endIdx - 1) $orderData $itemData $delayMs 0 $hudOrder $hudItem)) { return $false }
                }
            }
            $i = $endIdx + 1
            continue
        }

        if ($st.type -eq "Loop End") {
            $i++
            continue
        }

        if ($st.type -eq "Pause") {
            $msg = if ([string]::IsNullOrWhiteSpace($st.value)) { "Checkpoint reached. Click Continue to resume." } else { $st.value }
            $oLabel = if ($hudOrder -ne "") { $hudOrder } else { "Checkpoint Pause" }
            if (-not (Wait-ForHudPause $msg $oLabel $hudItem)) { return $false }
            $i++
            continue
        }

        if (-not (Ensure-MillionWindowFocus $hudOrder $hudItem)) { return $false }
        Update-HudText $hudOrder $hudItem (Format-StepShortDesc $st)

        switch ($st.type) {
            "Key" {
                for ($r = 1; $r -le [int]$st.repeat; $r++) {
                    Send-SpecialKey $st.value
                    if (-not (Wait-Responsive $delayMs)) { return $false }
                }
            }
            "Field" {
                $val = ""
                switch ($st.value) {
                    "Customer"              { if ($null -ne $orderData) { $val = "$($orderData.customer_name)".Trim() } }
                    "Purchase Order Number" { if ($null -ne $orderData) { $val = "$($orderData.po_number)".Trim() } }
                    "Item: SKU"             { if ($null -ne $itemData)  { $val = "$($itemData.sku_code)".Trim() } }
                    "Item: Description"     { if ($null -ne $itemData)  { $val = "$($itemData.description)".Trim() } }
                    "Item: Remark"          { if ($null -ne $itemData)  { $val = "$($itemData.remark)".Trim() } }
                    "Item: Qty"             { if ($null -ne $itemData)  { $val = "$($itemData.qty)".Trim() } }
                    "Item: Unit Amount"     { if ($null -ne $itemData)  { $val = "$($itemData.amount_pcs)".Trim() } }
                    "Item: Total Amount"    { if ($null -ne $itemData)  { $val = "$($itemData.total_amount)".Trim() } }
                    "Item: Tax Code"        { if ($null -ne $itemData)  { $val = "$($itemData.tax_code)".Trim() } }
                }
                if ($val -ne "") { [System.Windows.Forms.SendKeys]::SendWait((Escape-SendKeys $val)) }
                if (-not (Wait-Responsive $delayMs)) { return $false }
            }
            "Type" {
                if ($st.value -ne "") { [System.Windows.Forms.SendKeys]::SendWait((Escape-SendKeys $st.value)) }
                if (-not (Wait-Responsive $delayMs)) { return $false }
            }
            "Click" {
                [Win32.KeyHelper]::SendLeftClick([int]$st.x, [int]$st.y, $false)
                if (-not (Wait-Responsive $delayMs)) { return $false }
            }
            "Double Click" {
                [Win32.KeyHelper]::SendLeftClick([int]$st.x, [int]$st.y, $true)
                if (-not (Wait-Responsive $delayMs)) { return $false }
            }
            "Wait (ms)" {
                $w = 500; [void][int]::TryParse($st.value, [ref]$w)
                if (-not (Wait-Responsive $w)) { return $false }
            }
        }
        $i++
    }
    return $true
}

function Start-AutofillRun {
    if ($script:isRunning) { $script:cancelRequested = $true; return }
    if ($script:currentSteps.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace("$($cmbRunSequence.SelectedItem)")) {
        Load-SequenceByName "$($cmbRunSequence.SelectedItem)"
    }
    if ($script:currentSteps.Count -eq 0) {
        Set-Status "No steps in selected sequence." $cDanger
        [System.Windows.Forms.MessageBox]::Show("No steps in selected sequence. Add steps in Sequence Builder first.", "Million Assistant") | Out-Null
        return
    }

    $needsOrders = $false
    foreach ($st in $script:currentSteps) {
        if ($st.type -eq "Loop Start" -and $st.value -eq "Orders") { $needsOrders = $true; break }
    }
    if ($needsOrders -and $script:ordersList.Count -eq 0) {
        Set-Status "No orders in queue to run." $cWarning
        [System.Windows.Forms.MessageBox]::Show("No orders in queue! Click 'Sync Queue' first, or remove 'Loop Start : Orders' to test standalone steps.", "Million Assistant") | Out-Null
        return
    }

    $startOrderIdx = 0
    if ($chkStartSelected.Checked -and $lvOrders.SelectedIndices.Count -gt 0) {
        $startOrderIdx = [int]$lvOrders.SelectedIndices[0]
    }

    Save-AppSettings
    Save-CurrentSequenceTxt

    $script:isRunning = $true
    $script:cancelRequested = $false
    $script:targetHwnd = [IntPtr]::Zero
    $btnStartRun.Enabled = $false

    try {
        $delayMs = [int]$numDelay.Value
        $cdSec   = [int]$numCountdown.Value

        $form.WindowState = "Minimized"
        Show-HudOverlay $false

        for ($s = $cdSec; $s -ge 1; $s--) {
            $ordHint = if ($script:ordersList.Count -gt 0) { "Starting at Order #$($startOrderIdx + 1) of $($script:ordersList.Count)" } else { "Standalone step run (no orders)" }
            Update-HudText "Starting in $s sec - Click Target Window" "Sequence: $($script:activeSeqName)" $ordHint ([System.Drawing.Color]::FromArgb(250, 204, 21))
            if (-not (Wait-Responsive 1000)) { break }
        }

        if (-not $script:cancelRequested) {
            $fgNow = [Win32.KeyHelper]::GetForegroundWindow()
            $script:targetHwnd = $fgNow
            $script:targetPid  = [Win32.KeyHelper]::GetWindowProcessId($fgNow)
            $defaultOrd = if ($script:ordersList.Count -gt 0) { $script:ordersList[$startOrderIdx] } else { $null }
            [void](Execute-Block $script:currentSteps 0 ($script:currentSteps.Count - 1) $defaultOrd $null $delayMs $startOrderIdx "Running..." "")
        }

        if ($script:cancelRequested) {
            if (-not $lblStatus.Text.StartsWith("Error:")) {
                Set-Status "Stopped by user (F12)." $cDanger
            }
        } else {
            Set-Status "Sequence '$($script:activeSeqName)' completed!" $cSuccess
        }
    } catch {
        Set-Status "Run Error: $($_.Exception.Message)" $cDanger
        [System.Windows.Forms.MessageBox]::Show("Autofill error: $($_.Exception.Message)", "Million Assistant Error") | Out-Null
    } finally {
        Close-HudOverlay
        $script:isRunning = $false
        $script:targetHwnd = [IntPtr]::Zero
        $btnStartRun.Enabled = $true
        $form.WindowState = "Normal"
        $form.Activate()
    }
}

$btnStartRun.Add_Click({ Start-AutofillRun })

# --- Startup ---
Load-AppSettings
$script:syncingSeqSelect = $true
Refresh-SequenceDropdowns $script:activeSeqName
Load-SequenceByName $script:activeSeqName
$script:syncingSeqSelect = $false
$watchTimer.Interval = ([int]$numWatchSec.Value) * 1000
$watchTimer.Start()

$form.Add_Shown({
    $splitSync.SplitterDistance = [int]($splitSync.Width / 2)
    Sync-QueueFromApi $true
    if ($chkAutoSync.Checked) {
        Sync-DoToCloud $false
        Sync-InvToCloud $false
    }
})
$form.Add_FormClosing({
    Save-AppSettings
    Close-HudOverlay
    $watchTimer.Stop()
    $watchTimer.Dispose()
})

[void]$form.ShowDialog()
