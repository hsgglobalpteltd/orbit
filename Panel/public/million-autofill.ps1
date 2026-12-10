# Million Autofill - Purchase Order to Delivery Order (Windows PowerShell 5.1)
# Lightweight Windows Forms GUI - Zero Installation Required

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::Tls12

# Win32 API for ESC kill-switch and real hardware keystrokes (fixes FoxPro/Million "YYY" bug)
if (-not ("Win32.KeyHelper" -as [type])) {
    Add-Type -Namespace Win32 -Name KeyHelper -MemberDefinition @"
[DllImport("user32.dll")]
public static extern short GetAsyncKeyState(int vKey);

[DllImport("user32.dll")]
public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

[DllImport("user32.dll")]
public static extern uint MapVirtualKey(uint uCode, uint uMapType);

public static void SendHardwareKey(byte vk, bool ctrl, bool shift, bool extended) {
    uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    uint KEYEVENTF_KEYUP       = 0x0002;
    uint extFlag = extended ? KEYEVENTF_EXTENDEDKEY : 0;
    byte scan = (byte)MapVirtualKey(vk, 0);

    if (ctrl) {
        byte ctrlScan = (byte)MapVirtualKey(0x11, 0);
        keybd_event(0x11, ctrlScan, 0, UIntPtr.Zero);
    }
    if (shift) {
        byte shiftScan = (byte)MapVirtualKey(0x10, 0);
        keybd_event(0x10, shiftScan, 0, UIntPtr.Zero);
    }
    keybd_event(vk, scan, extFlag, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(vk, scan, extFlag | KEYEVENTF_KEYUP, UIntPtr.Zero);
    if (shift) {
        byte shiftScan = (byte)MapVirtualKey(0x10, 0);
        keybd_event(0x10, shiftScan, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
    if (ctrl) {
        byte ctrlScan = (byte)MapVirtualKey(0x11, 0);
        keybd_event(0x11, ctrlScan, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
"@
}

$script:lastPresetPath  = Join-Path $PSScriptRoot "million-steps-v3.json"
$script:queueApiUrl     = "https://orbit.hsgglobalpteltd.workers.dev/api/orders/million-json"
$script:doSyncApiUrl    = "https://orbit.hsgglobalpteltd.workers.dev/api/orders/million-do-queue"
$script:lastQueueHash   = ""
$script:lastXmlHash     = ""
$script:isPolling       = $false
$script:isRunning       = $false
$script:cancelRequested = $false

# Data & Unified Steps Container
$script:ordersList = New-Object System.Collections.ArrayList
$script:steps      = New-Object System.Collections.ArrayList

function New-StepObj([string]$type, [string]$value, [int]$repeat = 1) {
    if ($repeat -lt 1) { $repeat = 1 }
    return [PSCustomObject]@{
        type   = $type
        value  = $value
        repeat = $repeat
    }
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

function Test-EscPressed {
    $state = [Win32.KeyHelper]::GetAsyncKeyState(0x1B)
    return (($state -band 0x8000) -ne 0)
}

function Wait-Responsive([int]$ms) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $ms) {
        [System.Windows.Forms.Application]::DoEvents()
        if ($script:cancelRequested -or (Test-EscPressed)) {
            $script:cancelRequested = $true
            return $false
        }
        Start-Sleep -Milliseconds 25
    }
    return $true
}

function Load-ExampleSteps {
    $script:steps.Clear()
    [void]$script:steps.Add((New-StepObj "Key"        "Ctrl+Tab"              1))
    [void]$script:steps.Add((New-StepObj "Loop Start" "Orders"                1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$script:steps.Add((New-StepObj "Key"        "Down"                  3))
    [void]$script:steps.Add((New-StepObj "Field"      "Customer"              1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$script:steps.Add((New-StepObj "Key"        "Tab"                   3))
    [void]$script:steps.Add((New-StepObj "Field"      "Purchase Order Number" 1))
    [void]$script:steps.Add((New-StepObj "Key"        "Tab"                   4))
    [void]$script:steps.Add((New-StepObj "Custom"     "SALE OF HSG GOODS"     1))
    [void]$script:steps.Add((New-StepObj "Key"        "Tab"                   4))
    [void]$script:steps.Add((New-StepObj "Custom"     "SALE OF HSG GOODS"     1))
    [void]$script:steps.Add((New-StepObj "Key"        "Tab"                   4))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$script:steps.Add((New-StepObj "Key"        "Down"                  1))
    [void]$script:steps.Add((New-StepObj "Loop Start" "Items"                 1))
    [void]$script:steps.Add((New-StepObj "Key"        "Down"                  3))
    [void]$script:steps.Add((New-StepObj "Field"      "Item: SKU"             1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 8))
    [void]$script:steps.Add((New-StepObj "Key"        "Delete"                1))
    [void]$script:steps.Add((New-StepObj "Key"        "Down"                  3))
    [void]$script:steps.Add((New-StepObj "Custom"     "HSG"                   1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 2))
    [void]$script:steps.Add((New-StepObj "Field"      "Item: Qty"             1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$script:steps.Add((New-StepObj "Field"      "Item: Unit Amount"     1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 1))
    [void]$script:steps.Add((New-StepObj "Field"      "Item: Total Amount"    1))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 9))
    [void]$script:steps.Add((New-StepObj "Loop End"   ""                      1))
    [void]$script:steps.Add((New-StepObj "Wait (ms)"  "5000"                  1))
    [void]$script:steps.Add((New-StepObj "Key"        "Shift+Tab"             3))
    [void]$script:steps.Add((New-StepObj "Key"        "Enter"                 2))
    [void]$script:steps.Add((New-StepObj "Loop End"   ""                      1))
}

function Save-PresetToFile([string]$path) {
    $payload = [ordered]@{
        key_delay_ms          = [int]$numDelay.Value
        countdown_sec         = [int]$numCountdown.Value
        autowatch_enabled     = [bool]$chkAutoWatch.Checked
        autowatch_sec         = [int]$numWatchSec.Value
        do_xml_path           = $txtXmlPath.Text.Trim()
        autowatch_xml_enabled = [bool]$chkAutoXml.Checked
        steps                 = @($script:steps)
    }
    $payload | ConvertTo-Json -Depth 6 | Set-Content -Path $path -Encoding UTF8
}

function Load-PresetFromFile([string]$path) {
    if (-not (Test-Path $path)) { return $false }
    $raw = Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json
    $script:steps.Clear()
    if ($null -ne $raw.steps) {
        foreach ($st in @($raw.steps)) {
            [void]$script:steps.Add((New-StepObj "$($st.type)" "$($st.value)" ([int]$st.repeat)))
        }
    }
    if ($null -ne $raw.key_delay_ms) {
        $numDelay.Value = [Math]::Min(2000, [Math]::Max(50, [int]$raw.key_delay_ms))
    }
    if ($null -ne $raw.countdown_sec) {
        $numCountdown.Value = [Math]::Min(10, [Math]::Max(1, [int]$raw.countdown_sec))
    }
    if ($null -ne $raw.autowatch_sec) {
        $numWatchSec.Value = [Math]::Min(300, [Math]::Max(2, [int]$raw.autowatch_sec))
        $watchTimer.Interval = ([int]$numWatchSec.Value) * 1000
    }
    if ($null -ne $raw.autowatch_enabled) {
        $chkAutoWatch.Checked = [bool]$raw.autowatch_enabled
    }
    if ($null -ne $raw.do_xml_path) {
        $txtXmlPath.Text = "$($raw.do_xml_path)"
    }
    if ($null -ne $raw.autowatch_xml_enabled) {
        $chkAutoXml.Checked = [bool]$raw.autowatch_xml_enabled
    }
    return $true
}

# --- Parse Million FRX2Any SpreadsheetML rptsdo1.xml ---
function Parse-MillionDoXml([string]$xmlPath) {
    if ([string]::IsNullOrWhiteSpace($xmlPath) -or (-not (Test-Path $xmlPath))) { return @() }
    [xml]$doc = Get-Content -Path $xmlPath -Raw -Encoding UTF8
    $nsMgr = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
    $nsMgr.AddNamespace("ss", "urn:schemas-microsoft-com:office:spreadsheet")

    $worksheets = $doc.SelectNodes("//ss:Worksheet", $nsMgr)
    $doByKey = [ordered]@{}

    foreach ($ws in $worksheets) {
        $rows = $ws.SelectNodes(".//ss:Table/ss:Row", $nsMgr)
        $doNumber = ""
        $doDate   = ""
        $poNumber = ""
        $inItems  = $false
        $items    = New-Object System.Collections.ArrayList

        foreach ($row in $rows) {
            $cells = @($row.SelectNodes("./ss:Cell", $nsMgr))
            if ($cells.Count -eq 0) { continue }

            $texts = @()
            foreach ($cell in $cells) {
                $dataNode = $cell.SelectSingleNode("./ss:Data", $nsMgr)
                $val = if ($null -ne $dataNode) { "$($dataNode.InnerText)".Trim() } else { "" }
                $texts += $val
            }
            $joined = ($texts -join " ").Trim()
            if ([string]::IsNullOrWhiteSpace($joined)) { continue }

            # Detect DO Number ("No. :")
            for ($c = 0; $c -lt $texts.Count - 1; $c++) {
                if ($texts[$c] -match "^No\.\s*:?$" -and $texts[$c + 1] -ne "") {
                    $doNumber = $texts[$c + 1].Trim()
                }
                if ($texts[$c] -match "^Date\s*:?$" -and $texts[$c + 1] -ne "") {
                    $doDate = $texts[$c + 1].Trim()
                }
                if ($texts[$c] -match "^P/O\s*Ref\.?\s*:?$" -and $texts[$c + 1] -ne "") {
                    $poNumber = $texts[$c + 1].Trim()
                }
            }

            if ($joined -match "Product\s+Code" -and $joined -match "Description" -and $joined -match "Quantity") {
                $inItems = $true
                continue
            }

            if ($inItems) {
                if ($joined -match "Total\s+Quantity" -or $joined -match "GOOD\s+RECEIVED") {
                    $inItems = $false
                    continue
                }
                # Expect item row: [LineNo, ProductCode, Description, Qty, (optional UOM)]
                $nonEmpty = @($texts | Where-Object { $_ -ne "" })
                if ($nonEmpty.Count -ge 4 -and $nonEmpty[0] -match "^\d+$") {
                    $qtyParsed = 0.0
                    [void][double]::TryParse(($nonEmpty[3] -replace "[^0-9.-]", ""), [ref]$qtyParsed)
                    $uomVal = if ($nonEmpty.Count -ge 5) { $nonEmpty[4].Trim() } else { "EA" }
                    [void]$items.Add([PSCustomObject]@{
                        sku          = $nonEmpty[1].Trim()
                        product_name = $nonEmpty[2].Trim()
                        qty          = $qtyParsed
                        uom          = $uomVal
                    })
                }
            }
        }

        if (-not [string]::IsNullOrWhiteSpace($poNumber) -and -not [string]::IsNullOrWhiteSpace($doNumber)) {
            $mergeKey = "$($poNumber.ToUpperInvariant())|$($doNumber.ToUpperInvariant())"
            if (-not $doByKey.Contains($mergeKey)) {
                $doByKey[$mergeKey] = [ordered]@{
                    po_number = $poNumber
                    do_number = $doNumber
                    do_date   = $doDate
                    items     = (New-Object System.Collections.ArrayList)
                }
            }
            foreach ($it in $items) {
                [void]$doByKey[$mergeKey].items.Add($it)
            }
        }
    }

    $result = @()
    foreach ($k in $doByKey.Keys) {
        $entry = $doByKey[$k]
        $result += [PSCustomObject]@{
            po_number = $entry.po_number
            do_number = $entry.do_number
            do_date   = $entry.do_date
            items     = @($entry.items)
        }
    }
    return $result
}

# --- Theme & Fonts ---
$cBg      = [System.Drawing.Color]::FromArgb(248, 249, 250)
$cCard    = [System.Drawing.Color]::White
$cPrimary = [System.Drawing.Color]::FromArgb(26, 115, 232)
$cSuccess = [System.Drawing.Color]::FromArgb(24, 128, 56)
$cDanger  = [System.Drawing.Color]::FromArgb(217, 48, 37)
$cText    = [System.Drawing.Color]::FromArgb(32, 33, 36)
$cMuted   = [System.Drawing.Color]::FromArgb(95, 99, 104)
$cBorder  = [System.Drawing.Color]::FromArgb(218, 220, 224)

$fTitle   = New-Object System.Drawing.Font("Segoe UI", 12, [System.Drawing.FontStyle]::Bold)
$fBold    = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)
$fReg     = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Regular)
$fSmall   = New-Object System.Drawing.Font("Segoe UI", 8.5, [System.Drawing.FontStyle]::Regular)
$fMono    = New-Object System.Drawing.Font("Consolas", 9.5)

# --- Main Form ---
$form = New-Object System.Windows.Forms.Form
$form.Text = "Million Autofill (Project 12)"
$form.Size = New-Object System.Drawing.Size(840, 750)
$form.MinimumSize = New-Object System.Drawing.Size(800, 660)
$form.StartPosition = "CenterScreen"
$form.BackColor = $cBg
$form.Font = $fReg
$form.TopMost = $true

# --- Header Bar ---
$pnlHeader = New-Object System.Windows.Forms.Panel
$pnlHeader.Dock = "Top"
$pnlHeader.Height = 58
$pnlHeader.BackColor = $cCard
$form.Controls.Add($pnlHeader)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = "Million Autofill"
$lblTitle.Font = $fTitle
$lblTitle.ForeColor = $cText
$lblTitle.AutoSize = $true
$lblTitle.Location = New-Object System.Drawing.Point(14, 8)
$pnlHeader.Controls.Add($lblTitle)

$lblSub = New-Object System.Windows.Forms.Label
$lblSub.Text = "Read Million JSON from B2B Orders & sync rptsdo1.xml back for DO verification."
$lblSub.Font = $fSmall
$lblSub.ForeColor = $cMuted
$lblSub.AutoSize = $true
$lblSub.Location = New-Object System.Drawing.Point(15, 32)
$pnlHeader.Controls.Add($lblSub)

$chkTopMost = New-Object System.Windows.Forms.CheckBox
$chkTopMost.Text = "Always on Top"
$chkTopMost.Checked = $true
$chkTopMost.AutoSize = $true
$chkTopMost.Font = $fSmall
$chkTopMost.ForeColor = $cMuted
$chkTopMost.Anchor = "Top, Right"
$chkTopMost.Location = New-Object System.Drawing.Point(715, 19)
$chkTopMost.Add_CheckedChanged({ $form.TopMost = $chkTopMost.Checked })
$pnlHeader.Controls.Add($chkTopMost)

# --- Bottom Status Bar ---
$lblStatus = New-Object System.Windows.Forms.Label
$lblStatus.Text = "Ready. Send POs to Million from B2B Orders, then click START RUN and open Delivery Order in Million."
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

# --- Bottom Run Control Panel ---
$pnlRun = New-Object System.Windows.Forms.Panel
$pnlRun.Dock = "Bottom"
$pnlRun.Height = 58
$pnlRun.BackColor = $cCard
$pnlRun.BorderStyle = "FixedSingle"
$form.Controls.Add($pnlRun)

$lblRunHint = New-Object System.Windows.Forms.Label
$lblRunHint.Text = "Press ESC anytime to stop."
$lblRunHint.Location = New-Object System.Drawing.Point(14, 20)
$lblRunHint.AutoSize = $true
$lblRunHint.Font = $fSmall
$lblRunHint.ForeColor = $cMuted
$pnlRun.Controls.Add($lblRunHint)

$btnRun = New-Object System.Windows.Forms.Button
$btnRun.Text = "START RUN"
$btnRun.Location = New-Object System.Drawing.Point(530, 9)
$btnRun.Size = New-Object System.Drawing.Size(280, 38)
$btnRun.Anchor = "Top, Right"
$btnRun.FlatStyle = "Flat"
$btnRun.BackColor = $cSuccess
$btnRun.ForeColor = [System.Drawing.Color]::White
$btnRun.Font = $fBold
$btnRun.FlatAppearance.BorderSize = 0
$pnlRun.Controls.Add($btnRun)

# --- Main TabControl ---
$tabs = New-Object System.Windows.Forms.TabControl
$tabs.Dock = "Fill"
$tabs.Padding = New-Object System.Drawing.Point(16, 6)
$form.Controls.Add($tabs)
$tabs.BringToFront()

$tabData = New-Object System.Windows.Forms.TabPage
$tabData.Text = "Order Queue"
$tabData.BackColor = $cBg
$tabData.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabData)

$tabSteps = New-Object System.Windows.Forms.TabPage
$tabSteps.Text = "Setting"
$tabSteps.BackColor = $cBg
$tabSteps.Padding = New-Object System.Windows.Forms.Padding(12)
$tabs.TabPages.Add($tabSteps)

$tabTutorial = New-Object System.Windows.Forms.TabPage
$tabTutorial.Text = "Tutorial"
$tabTutorial.BackColor = $cBg
$tabTutorial.Padding = New-Object System.Windows.Forms.Padding(16)
$tabs.TabPages.Add($tabTutorial)

# ==========================================================
# TAB 1: ORDER QUEUE
# ==========================================================

$btnRefreshApi = New-Object System.Windows.Forms.Button
$btnRefreshApi.Text = "Refresh Now"; $btnRefreshApi.Location = New-Object System.Drawing.Point(12, 12); $btnRefreshApi.Size = New-Object System.Drawing.Size(110, 32)
$btnRefreshApi.FlatStyle = "Flat"; $btnRefreshApi.BackColor = $cPrimary; $btnRefreshApi.ForeColor = [System.Drawing.Color]::White; $btnRefreshApi.Font = $fBold; $btnRefreshApi.FlatAppearance.BorderSize = 0
$tabData.Controls.Add($btnRefreshApi)

$btnClearData = New-Object System.Windows.Forms.Button
$btnClearData.Text = "Clear All"; $btnClearData.Location = New-Object System.Drawing.Point(130, 12); $btnClearData.Size = New-Object System.Drawing.Size(85, 32)
$btnClearData.FlatStyle = "Flat"; $btnClearData.BackColor = $cCard; $btnClearData.ForeColor = $cDanger; $btnClearData.FlatAppearance.BorderColor = $cBorder
$tabData.Controls.Add($btnClearData)

$btnSyncDoNow = New-Object System.Windows.Forms.Button
$btnSyncDoNow.Text = "Sync XML DO"; $btnSyncDoNow.Location = New-Object System.Drawing.Point(222, 12); $btnSyncDoNow.Size = New-Object System.Drawing.Size(110, 32)
$btnSyncDoNow.FlatStyle = "Flat"; $btnSyncDoNow.BackColor = $cCard; $btnSyncDoNow.ForeColor = $cSuccess; $btnSyncDoNow.Font = $fBold; $btnSyncDoNow.FlatAppearance.BorderColor = $cBorder
$tabData.Controls.Add($btnSyncDoNow)

$lblWatchFile = New-Object System.Windows.Forms.Label
$lblWatchFile.Text = "Queue: Waiting for Million JSON..."
$lblWatchFile.Location = New-Object System.Drawing.Point(344, 19); $lblWatchFile.Size = New-Object System.Drawing.Size(440, 20)
$lblWatchFile.Anchor = "Top, Left, Right"; $lblWatchFile.Font = $fSmall; $lblWatchFile.ForeColor = $cMuted
$tabData.Controls.Add($lblWatchFile)

$lblOrdersHdr = New-Object System.Windows.Forms.Label
$lblOrdersHdr.Text = "Order Queue (0)"; $lblOrdersHdr.Location = New-Object System.Drawing.Point(12, 56); $lblOrdersHdr.Size = New-Object System.Drawing.Size(260, 20)
$lblOrdersHdr.Font = $fBold; $lblOrdersHdr.ForeColor = $cPrimary
$tabData.Controls.Add($lblOrdersHdr)

$lstOrders = New-Object System.Windows.Forms.ListBox
$lstOrders.Location = New-Object System.Drawing.Point(12, 78); $lstOrders.Size = New-Object System.Drawing.Size(265, 465)
$lstOrders.Anchor = "Top, Bottom, Left"; $lstOrders.Font = $fReg; $lstOrders.BorderStyle = "FixedSingle"; $lstOrders.IntegralHeight = $false; $lstOrders.ScrollAlwaysVisible = $true
$tabData.Controls.Add($lstOrders)

$lblSelectedHdr = New-Object System.Windows.Forms.Label
$lblSelectedHdr.Text = "Items in Selected Order"; $lblSelectedHdr.Location = New-Object System.Drawing.Point(290, 56); $lblSelectedHdr.Size = New-Object System.Drawing.Size(480, 20)
$lblSelectedHdr.Anchor = "Top, Left, Right"; $lblSelectedHdr.Font = $fBold; $lblSelectedHdr.ForeColor = $cSuccess
$tabData.Controls.Add($lblSelectedHdr)

$lvItems = New-Object System.Windows.Forms.ListView
$lvItems.Location = New-Object System.Drawing.Point(290, 78); $lvItems.Size = New-Object System.Drawing.Size(502, 465)
$lvItems.Anchor = "Top, Bottom, Left, Right"; $lvItems.View = "Details"; $lvItems.FullRowSelect = $true; $lvItems.GridLines = $true; $lvItems.BackColor = $cCard; $lvItems.BorderStyle = "FixedSingle"
[void]$lvItems.Columns.Add("#", 34)
[void]$lvItems.Columns.Add("SKU", 150)
[void]$lvItems.Columns.Add("Qty", 75)
[void]$lvItems.Columns.Add("Unit Amount", 105)
[void]$lvItems.Columns.Add("Total Amount", 115)
$tabData.Controls.Add($lvItems)

function Refresh-OrdersUI([int]$selectIdx = 0) {
    $lstOrders.Items.Clear()
    $lblOrdersHdr.Text = "Order Queue ($($script:ordersList.Count))"
    for ($i = 0; $i -lt $script:ordersList.Count; $i++) {
        $ord = $script:ordersList[$i]
        [void]$lstOrders.Items.Add("$($i + 1). $($ord.purchase_order_number) | $($ord.customer)")
    }
    if ($script:ordersList.Count -gt 0) {
        if ($selectIdx -lt 0 -or $selectIdx -ge $script:ordersList.Count) { $selectIdx = 0 }
        $lstOrders.SelectedIndex = $selectIdx
    } else {
        $lvItems.Items.Clear()
        $lblSelectedHdr.Text = "Items in Selected Order"
    }
}

$lstOrders.Add_SelectedIndexChanged({
    $lvItems.Items.Clear()
    $idx = $lstOrders.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:ordersList.Count) { return }
    $ord = $script:ordersList[$idx]
    $lblSelectedHdr.Text = "PO: $($ord.purchase_order_number)   |   Customer: $($ord.customer)"
    $n = 0
    foreach ($it in @($ord.items)) {
        $n++
        $lvi = New-Object System.Windows.Forms.ListViewItem("$n")
        [void]$lvi.SubItems.Add("$($it.sku)")
        [void]$lvi.SubItems.Add("$($it.qty)")
        [void]$lvi.SubItems.Add("$($it.unit_amount)")
        [void]$lvi.SubItems.Add("$($it.total_amount)")
        [void]$lvItems.Items.Add($lvi)
    }
})

function Sync-QueueFromApi([bool]$force = $false) {
    if ($script:isRunning -or $script:isPolling) { return }
    $script:isPolling = $true
    try {
        $resp = Invoke-RestMethod -Uri $script:queueApiUrl -Method Get -TimeoutSec 10
        $ordersArr = if ($resp -is [System.Array]) { $resp } elseif ($null -ne $resp -and $null -ne $resp.orders) { @($resp.orders) } elseif ($null -ne $resp -and $null -ne $resp.purchase_order_number) { @($resp) } else { @() }

        $serialized = ($ordersArr | ConvertTo-Json -Depth 6 -Compress)
        if ($force -or ($serialized -ne $script:lastQueueHash)) {
            $script:lastQueueHash = $serialized
            $script:ordersList.Clear()
            foreach ($entry in $ordersArr) {
                if ($null -ne $entry) { [void]$script:ordersList.Add($entry) }
            }
            Refresh-OrdersUI 0
            $timeNow = (Get-Date).ToString("HH:mm:ss")
            $lblWatchFile.Text = "Synced $($script:ordersList.Count) PO(s) at $timeNow"
            $lblWatchFile.ForeColor = $cSuccess
            Set-Status "Synced $($script:ordersList.Count) PO(s) from Million JSON." $cSuccess
        }
    } catch {
        if ($force) {
            Set-Status "Queue sync failed: $($_.Exception.Message)" $cDanger
        }
        $lblWatchFile.ForeColor = $cDanger
    } finally {
        $script:isPolling = $false
    }
}

function Sync-DoXmlToApi([bool]$force = $false) {
    if ($script:isRunning) { return }
    $xmlPath = $txtXmlPath.Text.Trim()
    if ([string]::IsNullOrWhiteSpace($xmlPath) -or (-not (Test-Path $xmlPath))) {
        if ($force) { Set-Status "DO XML file not found: $xmlPath" $cDanger }
        return
    }
    try {
        $hashObj = Get-FileHash -Path $xmlPath -Algorithm SHA256
        $newHash = $hashObj.Hash
        if (-not $force -and $newHash -eq $script:lastXmlHash) { return }

        $parsedDos = @(Parse-MillionDoXml $xmlPath)
        if ($parsedDos.Count -eq 0) {
            if ($force) { Set-Status "No Delivery Orders found inside XML." $cDanger }
            return
        }

        $bodyJson = ([ordered]@{
            file_hash   = $newHash
            source_file = [System.IO.Path]::GetFileName($xmlPath)
            orders      = $parsedDos
        }) | ConvertTo-Json -Depth 6

        $res = Invoke-RestMethod -Uri $script:doSyncApiUrl -Method Post -ContentType "application/json" -Body $bodyJson -TimeoutSec 12
        $script:lastXmlHash = $newHash
        $timeNow = (Get-Date).ToString("HH:mm:ss")
        Set-Status "Uploaded $($parsedDos.Count) DO(s) from rptsdo1.xml at $timeNow. Click Sync DO in B2B Orders." $cSuccess
    } catch {
        if ($force) { Set-Status "XML DO upload failed: $($_.Exception.Message)" $cDanger }
    }
}

$watchTimer = New-Object System.Windows.Forms.Timer
$watchTimer.Interval = 5000
$watchTimer.Add_Tick({
    if (-not $script:isRunning) {
        if ($chkAutoWatch.Checked) { Sync-QueueFromApi $false }
        if ($chkAutoXml.Checked)   { Sync-DoXmlToApi $false }
    }
})
$watchTimer.Start()

$btnRefreshApi.Add_Click({
    Set-Status "Checking Million JSON API..." $cPrimary
    Sync-QueueFromApi $true
})

$btnSyncDoNow.Add_Click({
    Set-Status "Reading DO XML and uploading..." $cPrimary
    Sync-DoXmlToApi $true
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
# TAB 2: SETTING (TIMING, XML PATH, AUTO-WATCH & STEP BUILDER)
# ==========================================================

$pnlStepsTop = New-Object System.Windows.Forms.Panel
$pnlStepsTop.Dock = "Top"
$pnlStepsTop.Height = 276
$pnlStepsTop.BackColor = $cBg
$tabSteps.Controls.Add($pnlStepsTop)

# General Timing & Auto-Watch Card
$grpGeneral = New-Object System.Windows.Forms.GroupBox
$grpGeneral.Text = "General Settings & rptsdo1.xml Path"
$grpGeneral.Location = New-Object System.Drawing.Point(0, 0)
$grpGeneral.Size = New-Object System.Drawing.Size(780, 96)
$grpGeneral.Anchor = "Top, Left, Right"
$grpGeneral.Font = $fBold
$grpGeneral.BackColor = $cCard
$pnlStepsTop.Controls.Add($grpGeneral)

$lblDelay = New-Object System.Windows.Forms.Label; $lblDelay.Text = "Key Delay (ms):"; $lblDelay.Location = New-Object System.Drawing.Point(12, 23); $lblDelay.AutoSize = $true; $lblDelay.Font = $fReg; $grpGeneral.Controls.Add($lblDelay)
$numDelay = New-Object System.Windows.Forms.NumericUpDown
$numDelay.Location = New-Object System.Drawing.Point(108, 20); $numDelay.Size = New-Object System.Drawing.Size(65, 24); $numDelay.Font = $fReg
$numDelay.Minimum = 50; $numDelay.Maximum = 2000; $numDelay.Increment = 50; $numDelay.Value = 150
$grpGeneral.Controls.Add($numDelay)

$lblCd = New-Object System.Windows.Forms.Label; $lblCd.Text = "Start Wait (s):"; $lblCd.Location = New-Object System.Drawing.Point(188, 23); $lblCd.AutoSize = $true; $lblCd.Font = $fReg; $grpGeneral.Controls.Add($lblCd)
$numCountdown = New-Object System.Windows.Forms.NumericUpDown
$numCountdown.Location = New-Object System.Drawing.Point(273, 20); $numCountdown.Size = New-Object System.Drawing.Size(52, 24); $numCountdown.Font = $fReg
$numCountdown.Minimum = 1; $numCountdown.Maximum = 10; $numCountdown.Value = 3
$grpGeneral.Controls.Add($numCountdown)

$chkAutoWatch = New-Object System.Windows.Forms.CheckBox
$chkAutoWatch.Text = "Auto-Watch Queue"; $chkAutoWatch.Checked = $true; $chkAutoWatch.AutoSize = $true
$chkAutoWatch.Location = New-Object System.Drawing.Point(345, 22); $chkAutoWatch.Font = $fReg; $chkAutoWatch.ForeColor = $cText
$grpGeneral.Controls.Add($chkAutoWatch)

$lblWatchSec = New-Object System.Windows.Forms.Label; $lblWatchSec.Text = "Every (s):"; $lblWatchSec.Location = New-Object System.Drawing.Point(485, 23); $lblWatchSec.AutoSize = $true; $lblWatchSec.Font = $fReg; $grpGeneral.Controls.Add($lblWatchSec)
$numWatchSec = New-Object System.Windows.Forms.NumericUpDown
$numWatchSec.Location = New-Object System.Drawing.Point(545, 20); $numWatchSec.Size = New-Object System.Drawing.Size(55, 24); $numWatchSec.Font = $fReg
$numWatchSec.Minimum = 2; $numWatchSec.Maximum = 300; $numWatchSec.Value = 5
$grpGeneral.Controls.Add($numWatchSec)

$chkAutoXml = New-Object System.Windows.Forms.CheckBox
$chkAutoXml.Text = "Auto-Watch XML"; $chkAutoXml.Checked = $true; $chkAutoXml.AutoSize = $true
$chkAutoXml.Location = New-Object System.Drawing.Point(618, 22); $chkAutoXml.Font = $fReg; $chkAutoXml.ForeColor = $cText
$grpGeneral.Controls.Add($chkAutoXml)

$lblXmlPath = New-Object System.Windows.Forms.Label; $lblXmlPath.Text = "rptsdo1.xml Path:"; $lblXmlPath.Location = New-Object System.Drawing.Point(12, 58); $lblXmlPath.AutoSize = $true; $lblXmlPath.Font = $fReg; $grpGeneral.Controls.Add($lblXmlPath)
$txtXmlPath = New-Object System.Windows.Forms.TextBox
$txtXmlPath.Location = New-Object System.Drawing.Point(120, 55); $txtXmlPath.Size = New-Object System.Drawing.Size(540, 24); $txtXmlPath.Font = $fReg
$txtXmlPath.Anchor = "Top, Left, Right"
$grpGeneral.Controls.Add($txtXmlPath)

$btnBrowseXml = New-Object System.Windows.Forms.Button
$btnBrowseXml.Text = "Browse..."; $btnBrowseXml.Location = New-Object System.Drawing.Point(668, 54); $btnBrowseXml.Size = New-Object System.Drawing.Size(96, 26)
$btnBrowseXml.Anchor = "Top, Right"; $btnBrowseXml.FlatStyle = "Flat"; $btnBrowseXml.BackColor = $cCard; $btnBrowseXml.Font = $fReg; $btnBrowseXml.FlatAppearance.BorderColor = $cBorder
$grpGeneral.Controls.Add($btnBrowseXml)

$btnBrowseXml.Add_Click({
    $ofd = New-Object System.Windows.Forms.OpenFileDialog
    $ofd.Title = "Select Million rptsdo1.xml"
    $ofd.Filter = "XML Files (*.xml)|*.xml|All Files (*.*)|*.*"
    if ($ofd.ShowDialog() -eq "OK") {
        $txtXmlPath.Text = $ofd.FileName
        Save-PresetToFile $script:lastPresetPath
        Sync-DoXmlToApi $true
    }
})

$txtXmlPath.Add_Leave({ Save-PresetToFile $script:lastPresetPath })
$chkAutoWatch.Add_CheckedChanged({ Save-PresetToFile $script:lastPresetPath })
$chkAutoXml.Add_CheckedChanged({ Save-PresetToFile $script:lastPresetPath })
$numWatchSec.Add_ValueChanged({
    $watchTimer.Interval = ([int]$numWatchSec.Value) * 1000
    Save-PresetToFile $script:lastPresetPath
})
$numDelay.Add_ValueChanged({ Save-PresetToFile $script:lastPresetPath })
$numCountdown.Add_ValueChanged({ Save-PresetToFile $script:lastPresetPath })

# Preset Toolbar
$btnLoadPreset  = New-Object System.Windows.Forms.Button; $btnLoadPreset.Text  = "Load Preset";        $btnLoadPreset.Location  = New-Object System.Drawing.Point(0, 104);   $btnLoadPreset.Size  = New-Object System.Drawing.Size(100, 28); $btnLoadPreset.FlatStyle = "Flat"; $btnLoadPreset.BackColor = $cCard; $btnLoadPreset.FlatAppearance.BorderColor = $cBorder
$btnSavePreset  = New-Object System.Windows.Forms.Button; $btnSavePreset.Text  = "Save Preset";        $btnSavePreset.Location  = New-Object System.Drawing.Point(106, 104); $btnSavePreset.Size  = New-Object System.Drawing.Size(100, 28); $btnSavePreset.FlatStyle = "Flat"; $btnSavePreset.BackColor = $cCard; $btnSavePreset.FlatAppearance.BorderColor = $cBorder
$btnLoadExample = New-Object System.Windows.Forms.Button; $btnLoadExample.Text = "Reset Default Steps"; $btnLoadExample.Location = New-Object System.Drawing.Point(212, 104); $btnLoadExample.Size = New-Object System.Drawing.Size(145, 28); $btnLoadExample.FlatStyle = "Flat"; $btnLoadExample.BackColor = $cCard; $btnLoadExample.ForeColor = $cPrimary; $btnLoadExample.FlatAppearance.BorderColor = $cBorder
$btnClearSteps  = New-Object System.Windows.Forms.Button; $btnClearSteps.Text  = "Clear All Steps";    $btnClearSteps.Location  = New-Object System.Drawing.Point(363, 104); $btnClearSteps.Size  = New-Object System.Drawing.Size(115, 28); $btnClearSteps.FlatStyle = "Flat"; $btnClearSteps.BackColor = $cCard; $btnClearSteps.ForeColor = $cDanger; $btnClearSteps.FlatAppearance.BorderColor = $cBorder
$pnlStepsTop.Controls.AddRange(@($btnLoadPreset, $btnSavePreset, $btnLoadExample, $btnClearSteps))

# Editor Card
$grpEditor = New-Object System.Windows.Forms.GroupBox
$grpEditor.Text = "Add / Edit Step"
$grpEditor.Location = New-Object System.Drawing.Point(0, 138)
$grpEditor.Size = New-Object System.Drawing.Size(780, 102)
$grpEditor.Anchor = "Top, Left, Right"
$grpEditor.Font = $fBold
$grpEditor.BackColor = $cCard
$pnlStepsTop.Controls.Add($grpEditor)

$lblType = New-Object System.Windows.Forms.Label; $lblType.Text = "Action:"; $lblType.Location = New-Object System.Drawing.Point(12, 26); $lblType.AutoSize = $true; $lblType.Font = $fReg; $grpEditor.Controls.Add($lblType)
$cmbActionType = New-Object System.Windows.Forms.ComboBox
$cmbActionType.Location = New-Object System.Drawing.Point(64, 23); $cmbActionType.Size = New-Object System.Drawing.Size(135, 24)
$cmbActionType.DropDownStyle = "DropDownList"; $cmbActionType.Font = $fReg
[void]$cmbActionType.Items.AddRange(@("Key", "Field", "Custom", "Wait (ms)", "Loop Start", "Loop End"))
$cmbActionType.SelectedIndex = 0
$grpEditor.Controls.Add($cmbActionType)

$lblVal = New-Object System.Windows.Forms.Label; $lblVal.Text = "Value:"; $lblVal.Location = New-Object System.Drawing.Point(212, 26); $lblVal.AutoSize = $true; $lblVal.Font = $fReg; $grpEditor.Controls.Add($lblVal)

$cmbKeyVal = New-Object System.Windows.Forms.ComboBox
$cmbKeyVal.Location = New-Object System.Drawing.Point(258, 23); $cmbKeyVal.Size = New-Object System.Drawing.Size(175, 24)
$cmbKeyVal.DropDownStyle = "DropDown"; $cmbKeyVal.Font = $fReg
[void]$cmbKeyVal.Items.AddRange(@("Tab", "Shift+Tab", "Ctrl+Tab", "Ctrl+Shift+Tab", "Enter", "Down", "Up", "Left", "Right", "Space", "Backspace", "Delete", "Home", "End", "F2", "F4", "Esc"))
$cmbKeyVal.SelectedIndex = 0
$grpEditor.Controls.Add($cmbKeyVal)

$cmbFieldVal = New-Object System.Windows.Forms.ComboBox
$cmbFieldVal.Location = New-Object System.Drawing.Point(258, 23); $cmbFieldVal.Size = New-Object System.Drawing.Size(210, 24)
$cmbFieldVal.DropDownStyle = "DropDownList"; $cmbFieldVal.Font = $fReg; $cmbFieldVal.Visible = $false
[void]$cmbFieldVal.Items.AddRange(@("Customer", "Purchase Order Number", "Item: SKU", "Item: Qty", "Item: Unit Amount", "Item: Total Amount"))
$cmbFieldVal.SelectedIndex = 0
$grpEditor.Controls.Add($cmbFieldVal)

$cmbLoopVal = New-Object System.Windows.Forms.ComboBox
$cmbLoopVal.Location = New-Object System.Drawing.Point(258, 23); $cmbLoopVal.Size = New-Object System.Drawing.Size(175, 24)
$cmbLoopVal.DropDownStyle = "DropDownList"; $cmbLoopVal.Font = $fReg; $cmbLoopVal.Visible = $false
[void]$cmbLoopVal.Items.AddRange(@("Orders", "Items", "Repeat"))
$cmbLoopVal.SelectedIndex = 0
$grpEditor.Controls.Add($cmbLoopVal)

$txtCustomVal = New-Object System.Windows.Forms.TextBox
$txtCustomVal.Location = New-Object System.Drawing.Point(258, 23); $txtCustomVal.Size = New-Object System.Drawing.Size(340, 24)
$txtCustomVal.Font = $fReg; $txtCustomVal.Visible = $false
$grpEditor.Controls.Add($txtCustomVal)

$lblRep = New-Object System.Windows.Forms.Label; $lblRep.Text = "Repeat:"; $lblRep.Location = New-Object System.Drawing.Point(448, 26); $lblRep.AutoSize = $true; $lblRep.Font = $fReg; $grpEditor.Controls.Add($lblRep)
$numRepeat = New-Object System.Windows.Forms.NumericUpDown
$numRepeat.Location = New-Object System.Drawing.Point(500, 23); $numRepeat.Size = New-Object System.Drawing.Size(60, 24)
$numRepeat.Font = $fReg; $numRepeat.Minimum = 1; $numRepeat.Maximum = 50; $numRepeat.Value = 1
$grpEditor.Controls.Add($numRepeat)

# Row 2 Buttons
$btnAddStep    = New-Object System.Windows.Forms.Button; $btnAddStep.Text    = "+ Add Step";  $btnAddStep.Location    = New-Object System.Drawing.Point(12, 60);  $btnAddStep.Size    = New-Object System.Drawing.Size(110, 30); $btnAddStep.FlatStyle = "Flat"; $btnAddStep.BackColor = $cPrimary; $btnAddStep.ForeColor = [System.Drawing.Color]::White; $btnAddStep.Font = $fBold; $btnAddStep.FlatAppearance.BorderSize = 0
$btnUpdateStep = New-Object System.Windows.Forms.Button; $btnUpdateStep.Text = "Update";      $btnUpdateStep.Location = New-Object System.Drawing.Point(128, 60); $btnUpdateStep.Size = New-Object System.Drawing.Size(85, 30);  $btnUpdateStep.FlatStyle = "Flat"; $btnUpdateStep.BackColor = $cCard; $btnUpdateStep.Font = $fReg; $btnUpdateStep.FlatAppearance.BorderColor = $cBorder
$btnUpStep     = New-Object System.Windows.Forms.Button; $btnUpStep.Text     = "Move Up";     $btnUpStep.Location     = New-Object System.Drawing.Point(219, 60); $btnUpStep.Size     = New-Object System.Drawing.Size(82, 30);  $btnUpStep.FlatStyle = "Flat"; $btnUpStep.BackColor = $cCard; $btnUpStep.Font = $fReg; $btnUpStep.FlatAppearance.BorderColor = $cBorder
$btnDownStep   = New-Object System.Windows.Forms.Button; $btnDownStep.Text   = "Move Down";   $btnDownStep.Location   = New-Object System.Drawing.Point(307, 60); $btnDownStep.Size   = New-Object System.Drawing.Size(92, 30);  $btnDownStep.FlatStyle = "Flat"; $btnDownStep.BackColor = $cCard; $btnDownStep.Font = $fReg; $btnDownStep.FlatAppearance.BorderColor = $cBorder
$btnDupStep    = New-Object System.Windows.Forms.Button; $btnDupStep.Text    = "Duplicate";   $btnDupStep.Location    = New-Object System.Drawing.Point(405, 60); $btnDupStep.Size    = New-Object System.Drawing.Size(82, 30);  $btnDupStep.FlatStyle = "Flat"; $btnDupStep.BackColor = $cCard; $btnDupStep.Font = $fReg; $btnDupStep.FlatAppearance.BorderColor = $cBorder
$btnDelStep    = New-Object System.Windows.Forms.Button; $btnDelStep.Text    = "Delete";      $btnDelStep.Location    = New-Object System.Drawing.Point(493, 60); $btnDelStep.Size    = New-Object System.Drawing.Size(75, 30);  $btnDelStep.FlatStyle = "Flat"; $btnDelStep.BackColor = $cCard; $btnDelStep.ForeColor = $cDanger; $btnDelStep.Font = $fReg; $btnDelStep.FlatAppearance.BorderColor = $cBorder
$grpEditor.Controls.AddRange(@($btnAddStep, $btnUpdateStep, $btnUpStep, $btnDownStep, $btnDupStep, $btnDelStep))

function Update-EditorVisibility {
    $t = $cmbActionType.SelectedItem.ToString()
    $cmbKeyVal.Visible    = ($t -eq "Key")
    $cmbFieldVal.Visible  = ($t -eq "Field")
    $cmbLoopVal.Visible   = ($t -eq "Loop Start")
    $txtCustomVal.Visible = ($t -eq "Custom" -or $t -eq "Wait (ms)")
    $lblVal.Visible       = ($t -ne "Loop End")
    $showRep              = ($t -eq "Key") -or ($t -eq "Loop Start" -and $cmbLoopVal.SelectedItem.ToString() -eq "Repeat")
    $lblRep.Visible       = $showRep
    $numRepeat.Visible    = $showRep
    if ($t -eq "Wait (ms)" -and ($txtCustomVal.Text -notmatch '^\d+$')) { $txtCustomVal.Text = "500" }
}
$cmbActionType.Add_SelectedIndexChanged({ Update-EditorVisibility })
$cmbLoopVal.Add_SelectedIndexChanged({ Update-EditorVisibility })

# Action Sequence List
$lblSeq = New-Object System.Windows.Forms.Label
$lblSeq.Text = "Action Sequence (Runs Top to Bottom)"
$lblSeq.Location = New-Object System.Drawing.Point(0, 248)
$lblSeq.AutoSize = $true
$lblSeq.Font = $fBold
$lblSeq.ForeColor = $cPrimary
$pnlStepsTop.Controls.Add($lblSeq)

$lstSteps = New-Object System.Windows.Forms.ListBox
$lstSteps.Dock = "Fill"
$lstSteps.Font = $fMono
$lstSteps.BorderStyle = "FixedSingle"
$lstSteps.IntegralHeight = $false
$lstSteps.ScrollAlwaysVisible = $true
$lstSteps.HorizontalScrollbar = $true
$tabSteps.Controls.Add($lstSteps)
$lstSteps.BringToFront()

function Refresh-StepsUI([int]$selectIdx = -1) {
    $lstSteps.Items.Clear()
    $indent = 0
    for ($i = 0; $i -lt $script:steps.Count; $i++) {
        $st = $script:steps[$i]
        if ($st.type -eq "Loop End" -and $indent -gt 0) { $indent-- }
        $pad = "    " * $indent
        $num = "{0:D2}" -f ($i + 1)
        $line = switch ($st.type) {
            "Loop Start" {
                if ($st.value -eq "Repeat") { "$num. $pad=== LOOP START: Repeat x$($st.repeat) ===" }
                else                        { "$num. $pad=== LOOP START: $($st.value) ===" }
            }
            "Loop End"  { "$num. $pad=== END LOOP ===" }
            "Key"       { "$num. $pad[KEY]   $($st.value) x$($st.repeat)" }
            "Field"     { "$num. $pad[FIELD] $($st.value)" }
            "Custom"    { "$num. $pad[TEXT]  `"$($st.value)`"" }
            "Wait (ms)" { "$num. $pad[WAIT]  $($st.value) ms" }
            default     { "$num. $pad$($st.type): $($st.value)" }
        }
        [void]$lstSteps.Items.Add($line)
        if ($st.type -eq "Loop Start") { $indent++ }
    }
    if ($selectIdx -ge 0 -and $selectIdx -lt $lstSteps.Items.Count) {
        $lstSteps.SelectedIndex = $selectIdx
    }
}

$lstSteps.Add_SelectedIndexChanged({
    $idx = $lstSteps.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:steps.Count) { return }
    $st = $script:steps[$idx]
    $cmbActionType.SelectedItem = $st.type
    Update-EditorVisibility
    switch ($st.type) {
        "Key"        { $cmbKeyVal.Text = $st.value; $numRepeat.Value = [Math]::Min(50, [Math]::Max(1, [int]$st.repeat)) }
        "Field"      { $cmbFieldVal.SelectedItem = $st.value }
        "Loop Start" { $cmbLoopVal.SelectedItem = $st.value; Update-EditorVisibility; $numRepeat.Value = [Math]::Min(50, [Math]::Max(1, [int]$st.repeat)) }
        "Custom"     { $txtCustomVal.Text = $st.value }
        "Wait (ms)"  { $txtCustomVal.Text = $st.value }
    }
})

function Read-StepFromEditor {
    $t = $cmbActionType.SelectedItem.ToString()
    $v = ""; $r = 1
    switch ($t) {
        "Key"        { $v = $cmbKeyVal.Text.Trim(); $r = [int]$numRepeat.Value }
        "Field"      { $v = $cmbFieldVal.SelectedItem.ToString() }
        "Loop Start" { $v = $cmbLoopVal.SelectedItem.ToString(); $r = if ($v -eq "Repeat") { [int]$numRepeat.Value } else { 1 } }
        "Loop End"   { $v = "" }
        "Custom"     { $v = $txtCustomVal.Text }
        "Wait (ms)"  { $v = if ($txtCustomVal.Text -match '^\d+$') { $txtCustomVal.Text } else { "500" } }
    }
    return (New-StepObj $t $v $r)
}

$btnAddStep.Add_Click({
    $st = Read-StepFromEditor
    if ($st.type -eq "Key" -and [string]::IsNullOrWhiteSpace($st.value)) {
        Set-Status "Please select or type a key." $cDanger
        return
    }
    $insertAt = if ($lstSteps.SelectedIndex -ge 0) { $lstSteps.SelectedIndex + 1 } else { $script:steps.Count }
    $script:steps.Insert($insertAt, $st)
    Refresh-StepsUI $insertAt
    Save-PresetToFile $script:lastPresetPath
    Set-Status "Added step #$($insertAt + 1)." $cSuccess
})

$btnUpdateStep.Add_Click({
    $idx = $lstSteps.SelectedIndex
    if ($idx -lt 0) { Set-Status "Select a step to update." $cDanger; return }
    $script:steps[$idx] = Read-StepFromEditor
    Refresh-StepsUI $idx
    Save-PresetToFile $script:lastPresetPath
    Set-Status "Updated step #$($idx + 1)." $cSuccess
})

$btnUpStep.Add_Click({
    $i = $lstSteps.SelectedIndex
    if ($i -le 0) { return }
    $tmp = $script:steps[$i]; $script:steps[$i] = $script:steps[$i - 1]; $script:steps[$i - 1] = $tmp
    Refresh-StepsUI ($i - 1)
    Save-PresetToFile $script:lastPresetPath
})

$btnDownStep.Add_Click({
    $i = $lstSteps.SelectedIndex
    if ($i -lt 0 -or $i -ge ($script:steps.Count - 1)) { return }
    $tmp = $script:steps[$i]; $script:steps[$i] = $script:steps[$i + 1]; $script:steps[$i + 1] = $tmp
    Refresh-StepsUI ($i + 1)
    Save-PresetToFile $script:lastPresetPath
})

$btnDupStep.Add_Click({
    $i = $lstSteps.SelectedIndex
    if ($i -lt 0) { return }
    $orig = $script:steps[$i]
    $script:steps.Insert($i + 1, (New-StepObj $orig.type $orig.value $orig.repeat))
    Refresh-StepsUI ($i + 1)
    Save-PresetToFile $script:lastPresetPath
})

$btnDelStep.Add_Click({
    $i = $lstSteps.SelectedIndex
    if ($i -lt 0) { return }
    $script:steps.RemoveAt($i)
    $nextSel = [Math]::Min($i, $script:steps.Count - 1)
    Refresh-StepsUI $nextSel
    Save-PresetToFile $script:lastPresetPath
})

$btnSavePreset.Add_Click({
    $sfd = New-Object System.Windows.Forms.SaveFileDialog
    $sfd.Title = "Save Step Preset"; $sfd.FileName = "million-flow.json"; $sfd.Filter = "Preset JSON (*.json)|*.json"
    if ($sfd.ShowDialog() -eq "OK") { Save-PresetToFile $sfd.FileName; Set-Status "Preset saved." $cSuccess }
})

$btnLoadPreset.Add_Click({
    $ofd = New-Object System.Windows.Forms.OpenFileDialog
    $ofd.Title = "Load Step Preset"; $ofd.Filter = "Preset JSON (*.json)|*.json|All Files (*.*)|*.*"
    if ($ofd.ShowDialog() -eq "OK") {
        try {
            [void](Load-PresetFromFile $ofd.FileName)
            Refresh-StepsUI
            Save-PresetToFile $script:lastPresetPath
            Set-Status "Preset loaded." $cSuccess
        } catch { Set-Status "Failed to load preset: $($_.Exception.Message)" $cDanger }
    }
})

$btnLoadExample.Add_Click({ Load-ExampleSteps; Refresh-StepsUI; Save-PresetToFile $script:lastPresetPath; Set-Status "Reset to default 34-step flow." $cSuccess })
$btnClearSteps.Add_Click({ $script:steps.Clear(); Refresh-StepsUI; Save-PresetToFile $script:lastPresetPath; Set-Status "All steps cleared." $cMuted })

# ==========================================================
# TAB 3: TUTORIAL
# ==========================================================

$pnlTutCard = New-Object System.Windows.Forms.Panel
$pnlTutCard.Dock = "Fill"
$pnlTutCard.BackColor = $cCard
$pnlTutCard.BorderStyle = "FixedSingle"
$pnlTutCard.Padding = New-Object System.Windows.Forms.Padding(20)
$tabTutorial.Controls.Add($pnlTutCard)

$txtTutorial = New-Object System.Windows.Forms.TextBox
$txtTutorial.Dock = "Fill"
$txtTutorial.Multiline = $true
$txtTutorial.ReadOnly = $true
$txtTutorial.BorderStyle = "None"
$txtTutorial.BackColor = $cCard
$txtTutorial.ForeColor = $cText
$txtTutorial.Font = New-Object System.Drawing.Font("Segoe UI", 10)
$txtTutorial.ScrollBars = "Vertical"
$txtTutorial.Text = @"
HOW TO USE MILLION AUTOFILL (PO TO DO)
==================================================

Step 1: Send PO(s) to Million in B2B Orders
   Upload/select PO(s) in B2B Orders and click "Send to Million".
   This app watches the Million JSON endpoint and loads them into "Order Queue".

Step 2: Configure rptsdo1.xml Path (Setting Tab)
   Set your local Million rptsdo1.xml path in the "Setting" tab.
   When Million exports DOs to rptsdo1.xml, this app uploads them automatically
   (or click "Sync XML DO") so B2B Orders shows "Sync DO" for verification.

Step 3: Start Autofill into Million System
   1. Check the "Order Queue" tab to confirm your POs and items are loaded.
   2. Click the green "START RUN" button at the bottom.
   3. Immediately click into the Delivery Order window in Million System before the countdown ends.

Step 4: Verify & Sync DO in B2B Orders
   - Press ESC at any time to stop typing immediately.
   - Export DOs to rptsdo1.xml in Million, then click "Sync DO" in B2B Orders
     to compare PO vs DO items and confirm DO generation.
"@
$pnlTutCard.Controls.Add($txtTutorial)

# ==========================================================
# RECURSIVE NESTED LOOP EXECUTION ENGINE
# ==========================================================

function Find-MatchingLoopEnd([int]$startIdx) {
    $depth = 0
    for ($k = $startIdx; $k -lt $script:steps.Count; $k++) {
        if ($script:steps[$k].type -eq "Loop Start") { $depth++ }
        elseif ($script:steps[$k].type -eq "Loop End") {
            $depth--
            if ($depth -eq 0) { return $k }
        }
    }
    return -1
}

function Execute-Block([int]$fromIdx, [int]$toIdx, $orderData, $itemData, [int]$delayMs) {
    $i = $fromIdx
    while ($i -le $toIdx) {
        if ($script:cancelRequested) { return $false }
        $st = $script:steps[$i]

        if ($st.type -eq "Loop Start") {
            $endIdx = Find-MatchingLoopEnd $i
            if ($endIdx -lt 0 -or $endIdx -gt $toIdx) {
                Set-Status "Error: Loop Start at step #$($i + 1) has no matching Loop End." $cDanger
                $script:cancelRequested = $true
                return $false
            }
            if ($st.value -eq "Orders") {
                $oNum = 0
                foreach ($ord in @($script:ordersList)) {
                    $oNum++
                    Set-Status "Order $oNum/$($script:ordersList.Count): $($ord.purchase_order_number) (ESC to stop)" $cPrimary
                    if (-not (Execute-Block ($i + 1) ($endIdx - 1) $ord $null $delayMs)) { return $false }
                }
            } elseif ($st.value -eq "Items") {
                if ($null -ne $orderData -and $null -ne $orderData.items) {
                    $itArr = @($orderData.items)
                    $itNum = 0
                    foreach ($it in $itArr) {
                        $itNum++
                        Set-Status "PO $($orderData.purchase_order_number) | Item $itNum/$($itArr.Count): $($it.sku) (ESC to stop)" $cSuccess
                        if (-not (Execute-Block ($i + 1) ($endIdx - 1) $orderData $it $delayMs)) { return $false }
                    }
                }
            } elseif ($st.value -eq "Repeat") {
                for ($r = 1; $r -le [int]$st.repeat; $r++) {
                    if (-not (Execute-Block ($i + 1) ($endIdx - 1) $orderData $itemData $delayMs)) { return $false }
                }
            }
            $i = $endIdx + 1
            continue
        }

        if ($st.type -eq "Loop End") {
            $i++
            continue
        }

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
                    "Customer"              { if ($null -ne $orderData) { $val = "$($orderData.customer)".Trim() } }
                    "Purchase Order Number" { if ($null -ne $orderData) { $val = "$($orderData.purchase_order_number)".Trim() } }
                    "Item: SKU"             { if ($null -ne $itemData)  { $val = "$($itemData.sku)".Trim() } }
                    "Item: Qty"             { if ($null -ne $itemData)  { $val = "$($itemData.qty)".Trim() } }
                    "Item: Unit Amount"     { if ($null -ne $itemData)  { $val = "$($itemData.unit_amount)".Trim() } }
                    "Item: Total Amount"    { if ($null -ne $itemData)  { $val = "$($itemData.total_amount)".Trim() } }
                }
                if ($val -ne "") { [System.Windows.Forms.SendKeys]::SendWait((Escape-SendKeys $val)) }
                if (-not (Wait-Responsive $delayMs)) { return $false }
            }
            "Custom" {
                if ($st.value -ne "") { [System.Windows.Forms.SendKeys]::SendWait((Escape-SendKeys $st.value)) }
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

$btnRun.Add_Click({
    if ($script:isRunning) { $script:cancelRequested = $true; return }
    if ($script:steps.Count -eq 0) { Set-Status "No steps in Setting tab." $cDanger; return }

    Save-PresetToFile $script:lastPresetPath
    $script:isRunning = $true
    $script:cancelRequested = $false
    $btnRun.BackColor = $cDanger
    $btnRun.Text = "STOP NOW  (or Press ESC)"

    $delayMs = [int]$numDelay.Value
    $cdSec   = [int]$numCountdown.Value

    for ($s = $cdSec; $s -ge 1; $s--) {
        Set-Status "OPEN DELIVERY ORDER WINDOW IN MILLION! Starting in $s sec... (ESC to cancel)" $cDanger
        if (-not (Wait-Responsive 1000)) { break }
    }

    if (-not $script:cancelRequested) {
        $defaultOrd = if ($script:ordersList.Count -gt 0) { $script:ordersList[0] } else { $null }
        [void](Execute-Block 0 ($script:steps.Count - 1) $defaultOrd $null $delayMs)
    }

    $script:isRunning = $false
    $btnRun.BackColor = $cSuccess
    $btnRun.Text = "START RUN"

    if ($script:cancelRequested) {
        if (-not $lblStatus.Text.StartsWith("Error:")) {
            Set-Status "Stopped by user (ESC)." $cDanger
        }
    } else {
        Set-Status "Completed! Verify entries in Million before saving." $cSuccess
    }
})

# --- Startup ---
if (-not (Load-PresetFromFile $script:lastPresetPath)) { Load-ExampleSteps }
Refresh-StepsUI
$form.Add_Shown({
    Sync-QueueFromApi $true
    if ($chkAutoXml.Checked -and $txtXmlPath.Text.Trim() -ne "") {
        Sync-DoXmlToApi $false
    }
})
$form.Add_FormClosing({ $watchTimer.Stop(); $watchTimer.Dispose() })

[void]$form.ShowDialog()
