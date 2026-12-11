# Run on a fresh Windows CI runner. Use only UI Automation on the installed app's own window.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Use the Windows packaging job to test the current-user installer.'
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Find-AppControl($process, $name, $type) {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    $byName = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $name)
    $byType = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
    $condition = [System.Windows.Automation.AndCondition]::new($byName, $byType)
    do {
        $process.Refresh()
        if ($process.HasExited) { throw "Installed app exited before displaying $name." }
        if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
            $control = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
            if ($null -ne $control) { return $control }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "The installed app did not display $name."
}

function Invoke-Ledger {
    $output = & $cli @args --compact
    if ($LASTEXITCODE -ne 0) { throw "wl $($args[0]) failed ($LASTEXITCODE)." }
    return ($output | ConvertFrom-Json)
}

$assets = (Resolve-Path 'release-assets').Path
$cli = Join-Path $assets 'wl.exe'
$qa = Join-Path $env:RUNNER_TEMP ("ledger-smoke-" + [guid]::NewGuid())
$installDir = Join-Path $qa 'app'
$planner = Join-Path $qa 'BuildPlanner'
$fixture = Join-Path $planner 'titan-warrior.build'
New-Item -ItemType Directory -Path $planner | Out-Null
Copy-Item 'tests/fixtures/official-build/titan-warrior.build' $fixture
$env:WL_CONTROL_FILE = Join-Path $qa 'control.json'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $qa 'webview'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-renderer-accessibility'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$installer = Start-Process (Join-Path $assets 'Wraeclast-Ledger-windows-x64-setup.exe') -ArgumentList "/S /D=$installDir" -Wait -PassThru
if ($installer.ExitCode -ne 0) { throw "NSIS installation failed ($($installer.ExitCode))." }
$portableHash = (Get-FileHash (Join-Path $assets 'Wraeclast-Ledger-windows-x64-portable.exe')).Hash
$installed = @(Get-ChildItem $installDir -Filter '*.exe' | Where-Object { (Get-FileHash $_.FullName).Hash -eq $portableHash })
if ($installed.Count -ne 1) { throw 'The installed executable did not match the packaged portable executable.' }

$app = Start-Process $installed[0].FullName -PassThru
try {
    $setup = Find-AppControl $app '연동' ([System.Windows.Automation.ControlType]::Button)
    $setup.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $checkbox = Find-AppControl $app 'AI 에이전트 CLI 제어 (wl · 개발자용)' ([System.Windows.Automation.ControlType]::CheckBox)
    $toggle = $checkbox.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ($toggle.Current.ToggleState -ne [System.Windows.Automation.ToggleState]::Off) {
        throw 'Expected agent control to be off at first launch.'
    }
    $toggle.Toggle()
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    while (-not (Invoke-Ledger info).reachable) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'The installed app did not start its control port.' }
        Start-Sleep -Milliseconds 200
    }

    Invoke-Ledger build.guide.dir.set --path $planner | Out-Null
    # A save refreshes the file list through the same path as the desktop guide editor.
    Invoke-Ledger build.guide.save --file initial.build | Out-Null
    $guide = (Invoke-Ledger build.file.read --path $fixture).guide
    if ($guide.name -ne 'Titan Warrior') { throw 'Could not read the official guide in the installed app.' }
    $edited = Join-Path $qa 'editor-model.json'
    [IO.File]::WriteAllText($edited, ($guide | ConvertTo-Json -Depth 100 -Compress), ([System.Text.UTF8Encoding]::new($false)))
    Invoke-Ledger build.guide.set --guide "@$edited" | Out-Null
    Invoke-Ledger build.guide.save --file roundtrip.build | Out-Null
    $roundtrip = Join-Path $planner 'roundtrip.build'
    & node -e "const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync(p,'utf8')); require('node:assert/strict').deepEqual(read(process.argv[1]),read(process.argv[2]))" $fixture $roundtrip
    if ($LASTEXITCODE -ne 0) { throw 'The round-trip changed official .build fields.' }

    foreach ($enabled in @('true', 'false')) {
        Invoke-Ledger hud.set --enabled $enabled | Out-Null
        if ((Invoke-Ledger state).app.compactHud -ne [bool]::Parse($enabled)) { throw "HUD did not switch to $enabled." }
    }
    Write-Host 'PASS installed app: matching executable, visible settings, opt-in control, Titan .build equality and HUD round-trip.'
} finally {
    $app.Refresh()
    if (-not $app.HasExited) {
        [void]$app.CloseMainWindow()
        if (-not $app.WaitForExit(5000)) { $app.Kill(); $app.WaitForExit() }
    }
}

$uninstaller = Join-Path $installDir 'uninstall.exe'
$removal = Start-Process $uninstaller -ArgumentList '/S' -Wait -PassThru
if ($removal.ExitCode -ne 0 -or (Test-Path $installed[0].FullName)) {
    throw 'NSIS uninstall did not remove the installed executable.'
}
Write-Host 'PASS current-user uninstall removed the installed executable.'
