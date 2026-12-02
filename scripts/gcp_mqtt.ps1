<#
 MQTT broker (Mosquitto) for the Meraki MV cameras, on the dashboard VM.

   .\scripts\gcp_mqtt.ps1 up -AllowIp 203.0.113.10    install/configure the broker and open TLS port 8883 to that public IP
   .\scripts\gcp_mqtt.ps1 allow -AllowIp 203.0.113.10 change the allowed public IP (the lab's Internet address)
   .\scripts\gcp_mqtt.ps1 status                      service, listeners, allowed IP, last camera connections
   .\scripts\gcp_mqtt.ps1 teardown                    remove the firewall rule and stop the broker

 Credentials are generated once into secrets\mqtt-credentials.txt, the CA certificate to upload in Meraki is written to
 secrets\mqtt-ca.pem (both outside git). The dashboard VM must be running. After the first `up`, redeploy the dashboard
 (.\scripts\gcp_vm.ps1 update) so the backend receives MQTT_SUB_PASSWORD. See docs\MQTT_CAMERAS.md.
#>
param(
  [ValidateSet("up", "allow", "status", "teardown")][string]$Action = "status",
  [string]$AllowIp = "",
  [string]$Project = "gen-lang-client-0426716352",
  [string]$Zone = "us-central1-a",
  [string]$Vm = "sfumato",
  [string]$AddressName = "sfumato-dashboard-ip"
)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$secrets = Join-Path $root "secrets"
$creds = Join-Path $secrets "mqtt-credentials.txt"
$rule = "sfumato-mqtt"
$g = (Get-Command gcloud.cmd).Source

function G { $o = & $g @args 2>&1 | ForEach-Object { "$_" } | Out-String; $script:rc = $LASTEXITCODE; return $o.Trim() }
function Fail($m) { Write-Host $m -ForegroundColor Red; exit 1 }
# plink asks once about an unknown host key: "n" answers "connect without caching"
function Remote($cmd) { $o = "n" | & $g compute ssh $Vm "--zone=$Zone" "--project=$Project" --strict-host-key-checking=no "--command=$cmd" 2>&1 | ForEach-Object { "$_" } | Out-String; $script:rc = $LASTEXITCODE; return $o }
function Send($local, $remote) { $null = "n" | & $g compute scp $local "${Vm}:$remote" "--zone=$Zone" "--project=$Project" --strict-host-key-checking=no 2>&1; if ($LASTEXITCODE -ne 0) { Fail "copy to the VM failed (is it running?)" } }

function New-Password {
  $b = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return [Convert]::ToBase64String($b).Replace("+", "-").Replace("/", "_")
}
function Read-Cred($key) {
  $line = Get-Content $creds | Where-Object { $_ -like "$key=*" } | Select-Object -First 1
  if (-not $line) { Fail "'$key' missing in $creds" }
  return $line.Substring($key.Length + 1).Trim()
}
function Set-Firewall {
  if ($AllowIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { Fail "give the public IPv4 of the camera site: -AllowIp x.x.x.x" }
  $null = G compute firewall-rules describe $rule "--project=$Project"
  if ($script:rc -eq 0) { Write-Host (G compute firewall-rules update $rule "--source-ranges=$AllowIp/32" "--project=$Project") }
  else { Write-Host (G compute firewall-rules create $rule --allow=tcp:8883 "--source-ranges=$AllowIp/32" --target-tags=sfumato-web "--description=MQTT TLS from the camera site only" "--project=$Project") }
  if ($script:rc -ne 0) { Fail "firewall rule failed" }
}

switch ($Action) {
  "up" {
    $null = G compute firewall-rules describe $rule "--project=$Project"
    $ruleExists = ($script:rc -eq 0)
    if (-not $ruleExists -and -not $AllowIp) { Fail "first run: -AllowIp x.x.x.x is required" }
    $region = $Zone -replace '-[a-z]$', ''
    $ip = G compute addresses describe $AddressName "--region=$region" "--project=$Project" "--format=value(address)"
    if ($script:rc -ne 0 -or -not $ip) { Fail "static address $AddressName not found (run gcp_vm.ps1 up first)" }
    $hostName = ($ip -replace '\.', '-') + ".sslip.io"
    New-Item -ItemType Directory -Force $secrets | Out-Null
    if (-not (Test-Path $creds)) {
      @("MQTT broker (SFUMATO)", "host=$hostName", "port=8883 (TLS)", "camera user=meraki", "camera password=$(New-Password)",
        "subscriber user=sfumato", "subscriber password=$(New-Password)", "CA file=secrets/mqtt-ca.pem") | Set-Content $creds -Encoding ASCII
      Write-Host "Generated $creds"
    }
    $camera = Read-Cred "camera password"
    $sub = Read-Cred "subscriber password"

    $envFile = Join-Path ([IO.Path]::GetTempPath()) "sfumato-mqtt.env"
    [IO.File]::WriteAllText($envFile, "BROKER_HOST=$hostName`nBROKER_IP=$ip`nCAMERA_PASSWORD='$camera'`nSUB_PASSWORD='$sub'`n")
    $shFile = Join-Path ([IO.Path]::GetTempPath()) "sfumato-mqtt-setup.sh"
    [IO.File]::WriteAllText($shFile, ([IO.File]::ReadAllText((Join-Path $root "deploy\mqtt\mqtt-setup.sh")) -replace "`r`n", "`n"))
    try {
      Send $shFile "/tmp/mqtt-setup.sh"
      Send $envFile "/tmp/mqtt.env"
      $out = Remote "bash /tmp/mqtt-setup.sh /tmp/mqtt.env; rc=`$?; rm -f /tmp/mqtt.env /tmp/mqtt-setup.sh; exit `$rc"
    } finally { Remove-Item $envFile, $shFile -ErrorAction SilentlyContinue }
    $m = [regex]::Match($out, "(?s)-----CA-----.*?(-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----)")
    if ($script:rc -ne 0 -or -not $m.Success) { Write-Host $out; Fail "broker setup failed" }
    [IO.File]::WriteAllText((Join-Path $secrets "mqtt-ca.pem"), ($m.Groups[1].Value -replace "`r", "") + "`n")
    Write-Host "Broker active; CA written to secrets\mqtt-ca.pem" -ForegroundColor Green

    $vmEnv = Join-Path $secrets "gcp-vm.env"
    if ((Test-Path $vmEnv) -and -not (Select-String -Path $vmEnv -Pattern '^MQTT_SUB_PASSWORD=' -Quiet)) {
      Add-Content $vmEnv "`r`nMQTT_SUB_PASSWORD=$sub" -Encoding ASCII
      Write-Host "Added MQTT_SUB_PASSWORD to secrets\gcp-vm.env: now run .\scripts\gcp_vm.ps1 update"
    }
    if ($AllowIp) { Set-Firewall }
    Write-Host "`nMeraki > Cameras > MQTT broker: host $hostName, port 8883, user meraki, security TLS, CA secrets\mqtt-ca.pem"
  }
  "allow" { Set-Firewall }
  "status" {
    Write-Host (G compute firewall-rules describe $rule "--project=$Project" "--format=value(sourceRanges.list())")
    Write-Host (Remote "systemctl is-active mosquitto; sudo ss -ltn | grep -E ':(8883|1883) '; sudo grep 'New client connected' /var/log/mosquitto/mosquitto.log | grep meraki | tail -n 4 | cut -c1-200")
  }
  "teardown" {
    Write-Host (G compute firewall-rules delete $rule "--project=$Project" --quiet)
    Write-Host (Remote "sudo systemctl disable --now mosquitto; echo stopped")
  }
}
