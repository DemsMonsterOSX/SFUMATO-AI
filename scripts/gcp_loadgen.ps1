<#
 Load agent for the "power test" of the Demo page, on the load-generator VM (sfumato-lg, created by the scalability work).

   .\scripts\gcp_loadgen.ps1 setup    copy the agent and the load scripts to the VM and install it as a service (VM running)
   .\scripts\gcp_loadgen.ps1 start    start the VM (the service starts with it)      stop    stop the VM

 The agent listens on 8090, internal network only (no firewall rule opens it to the Internet), and needs the stream control token.
#>
param(
  [ValidateSet("setup", "start", "stop")][string]$Action = "start",
  [string]$Project = "gen-lang-client-0426716352",
  [string]$Zone = "us-central1-a",
  [string]$Vm = "sfumato-lg"
)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$g = (Get-Command gcloud.cmd).Source
function Fail($m) { Write-Host $m -ForegroundColor Red; exit 1 }
function Remote($cmd) { $o = "n" | & $g compute ssh $Vm "--zone=$Zone" "--project=$Project" --strict-host-key-checking=no "--command=$cmd" 2>&1 | ForEach-Object { "$_" } | Out-String; $script:rc = $LASTEXITCODE; return $o }
function Send($local, $remote) { $null = "n" | & $g compute scp $local "${Vm}:$remote" "--zone=$Zone" "--project=$Project" --strict-host-key-checking=no 2>&1; if ($LASTEXITCODE -ne 0) { Fail "copy of $local failed (is $Vm running?)" } }

switch ($Action) {
  "start" { & $g compute instances start $Vm "--zone=$Zone" "--project=$Project" }
  "stop" { & $g compute instances stop $Vm "--zone=$Zone" "--project=$Project" }
  "setup" {
    $tok = (Get-Content (Join-Path $root "secrets\stream-control-token.txt") -Raw).Trim()
    $boot = (1, 3, 4 | ForEach-Object { "sfumato-kafka-$_.$Zone.c.$Project.internal:9092" }) -join ","
    $tmp = [IO.Path]::GetTempPath()
    $envFile = Join-Path $tmp "loadagent.env"; [IO.File]::WriteAllText($envFile, "CONTROL_TOKEN=$tok`nBOOTSTRAP=$boot`n")
    $sh = Join-Path $tmp "loadagent-setup.sh"
    [IO.File]::WriteAllText($sh, (@'
set -euo pipefail
U=$(id -un); H=$HOME
sudo install -m 600 -o "$U" /tmp/loadagent.env /etc/sfumato-loadagent.env; rm -f /tmp/loadagent.env
sudo tee /etc/systemd/system/sfumato-loadagent.service >/dev/null <<UNIT
[Unit]
Description=Sfumato demo load agent
After=network-online.target
[Service]
User=$U
EnvironmentFile=/etc/sfumato-loadagent.env
Environment=LG_DIR=$H/lg
ExecStart=$H/lg/venv/bin/python -u $H/lg/agent.py
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload && sudo systemctl enable sfumato-loadagent >/dev/null 2>&1 && sudo systemctl restart sfumato-loadagent
sleep 2; systemctl is-active sfumato-loadagent
'@ -replace "`r`n", "`n"))
    try {
      $who = (Remote "echo HOME=`$HOME") -split "`n" | Where-Object { $_ -match "^HOME=" } | Select-Object -First 1
      if (-not $who) { Fail "cannot reach $Vm" }
      $h = $who.Trim().Substring(5)
      foreach ($f in "deploy\loadgen\agent.py", "streaming\scale_test.py", "streaming\scale_auto_test.py", "streaming\model\replay_known.parquet") { Send (Join-Path $root $f) "$h/lg/" }
      Send $envFile "/tmp/loadagent.env"
      Send $sh "/tmp/loadagent-setup.sh"
      $out = Remote "bash /tmp/loadagent-setup.sh; rc=`$?; rm -f /tmp/loadagent-setup.sh; exit `$rc"
    } finally { Remove-Item $envFile, $sh -ErrorAction SilentlyContinue }
    if ($script:rc -ne 0) { Write-Host $out; Fail "agent installation failed" }
    Write-Host "Load agent active on $Vm" -ForegroundColor Green
  }
}
