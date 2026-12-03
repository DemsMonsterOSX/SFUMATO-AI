<#
 "Ultimate" streaming layout: 3 identical Kafka brokers+controllers (c4-standard-4, replication 3, min in-sync 2) and dedicated
 scorer workers (c4-standard-4 Spot, 2 scorer processes each): one always on, the others started by the autoscaler.

   .\scripts\gcp_ultimate.ps1 build    new Kafka cluster on sfumato-kafka-1/3/4 (resized; old logs are moved aside, not deleted)
                                       and creation of the workers sfumato-scorer-c4-1..3
   .\scripts\gcp_ultimate.ps1 run      start the streaming applications (producer, CVE, controller + autoscaler, scorers)
   .\scripts\gcp_ultimate.ps1 halt     stop the streaming applications
   .\scripts\gcp_ultimate.ps1 status   machines
   .\scripts\gcp_ultimate.ps1 stop     stop brokers and workers      start   start brokers and the base worker

 Run .\scripts\gcp_stream.ps1 deploy-app first when the streaming code changed. The former brokers (sfumato-kafka-2, N1) and
 workers (n2) are left stopped.
#>
param(
  [ValidateSet("build", "run", "halt", "status", "stop", "start")][string]$Action = "status",
  [string]$Project = "gen-lang-client-0426716352",
  [string]$Zone = "us-central1-a",
  [string]$Bucket = "sfumato-soc-4ab8ab-artifacts",
  [string]$BrokerType = "c4-standard-4",
  [string]$WorkerType = "c4-standard-4",
  [int]$Partitions = 24,
  [int]$Procs = 2,
  [int]$Rate = 300,
  [switch]$AllWorkers,   # run: start the 3 workers and leave them on (autoscaler off); run again without it to restore autoscaling
  [switch]$Yes
)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$g = (Get-Command gcloud.cmd).Source
$sa = "sfumato-stream@$Project.iam.gserviceaccount.com"
$brokers = @{ 1 = "sfumato-kafka-1"; 3 = "sfumato-kafka-3"; 4 = "sfumato-kafka-4" }   # node id = number in the name
$workers = @(1..3 | ForEach-Object { "sfumato-scorer-c4-$_" })   # C4 quota: 24 vCPU per region = 3 brokers + 3 workers
$dns = "$Zone.c.$Project.internal"
$kver = "4.1.2"
$ksha = "78AC6E488B1071122F9608DFDB363F6FE50E1DBBC492347002C0398DFBF77E0D8CAA5BF794C5937379721004DFE92025937D238B0FAF4EB715529417FD43B491".ToLower()

function G { $o = & $g @args 2>&1 | ForEach-Object { "$_" } | Out-String; $script:rc = $LASTEXITCODE; return $o.Trim() }
function Step($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host $m -ForegroundColor Red; exit 1 }
function Meta($vm, [hashtable]$pairs, $startup) {
  $dir = Join-Path ([IO.Path]::GetTempPath()) "sfumato-ult-$vm"; New-Item -ItemType Directory -Force $dir | Out-Null
  $files = @(); foreach ($k in $pairs.Keys) { $f = Join-Path $dir $k; [IO.File]::WriteAllText($f, [string]$pairs[$k]); $files += "$k=$f" }
  if ($startup) {
    $s = Join-Path $dir "startup.sh"; [IO.File]::WriteAllText($s, ([IO.File]::ReadAllText((Join-Path $root "deploy\stream\$startup")) -replace "`r`n", "`n")); $files += "startup-script=$s"
  }
  return $files -join ","
}
function Serial($vm) { return (G compute instances get-serial-port-output $vm "--zone=$Zone" "--project=$Project") }
function Stream-Env($control) {
  $tok = (Get-Content (Join-Path $root "secrets\stream-control-token.txt") -Raw).Trim()
  $lines = @("SCENARIO=known", "RATE=$Rate", "THRESHOLD=0.5")
  if ($control) {
    $lines += "CONTROL_TOKEN=$tok"
    if (-not $AllWorkers) { $lines += @("AUTOSCALE=1", "AUTOSCALE_BASE=1", ("AUTOSCALE_WORKERS=" + (($workers | Select-Object -Skip 1) -join ","))) }
  }
  return $lines -join "`n"
}

switch ($Action) {
  "build" {
    if (-not $Yes) { $a = Read-Host "Builds a NEW Kafka cluster (current topics are abandoned) and creates 3 Spot $WorkerType workers. Cost not measured. Proceed? (y/N)"; if ($a -notmatch '^[yY]') { exit 1 } }
    $bootstrap = ($brokers.Keys | Sort-Object | ForEach-Object { "$($brokers[$_]).${dns}:9092" }) -join ","
    $voters = ($brokers.Keys | Sort-Object | ForEach-Object { "$_@$($brokers[$_]).${dns}:9093" }) -join ","
    $cid = python -c "import uuid,base64;print(base64.urlsafe_b64encode(uuid.uuid4().bytes).decode().rstrip('='))"
    Set-Content -Path (Join-Path $root "secrets\kafka-cluster-id.txt") -Value $cid -Encoding ASCII
    Step "Resize the brokers to $BrokerType"
    foreach ($n in @($brokers.Values) + "sfumato-kafka-2") { $null = G compute instances stop $n "--zone=$Zone" "--project=$Project" }
    foreach ($id in $brokers.Keys) {
      $n = $brokers[$id]
      $o = G compute instances set-machine-type $n "--machine-type=$BrokerType" "--zone=$Zone" "--project=$Project"
      if ($script:rc -ne 0) { Fail "resize of $n failed: $o" }
      $m = Meta $n @{ "kafka-node-id" = "$id"; "kafka-cluster-id" = $cid; "kafka-voters" = $voters; "kafka-bootstrap" = $bootstrap; "kafka-version" = $kver; "kafka-sha512" = $ksha
        "kafka-heap" = "4g"; "kafka-roles" = "broker,controller"; "kafka-rf" = "3"; "kafka-min-isr" = "2"; "kafka-brokers" = "3"; "kafka-partitions" = "$Partitions"; "stream-bucket" = $Bucket; "stream-roles" = ""; "scorer-procs" = "1" } "kafka-startup.sh"
      $o = G compute instances add-metadata $n "--zone=$Zone" "--project=$Project" "--metadata-from-file=$m"
      if ($script:rc -ne 0) { Fail "metadata of $n failed: $o" }
    }
    foreach ($n in $brokers.Values) { $o = G compute instances start $n "--zone=$Zone" "--project=$Project"; if ($script:rc -ne 0) { Fail "start of $n failed: $o" } }
    Step "Waiting for the topics"
    $deadline = (Get-Date).AddMinutes(12); $ok = $false
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Seconds 20
      $s = Serial "sfumato-kafka-1"
      $last = $s.Substring([Math]::Max(0, $s.LastIndexOf("== kafka startup")))
      if ($last -match "KAFKA_FAILED: [^\r\n]*") { Fail $Matches[0] }
      if ($last -match "TOPICS_READY brokers=(\d)") { $ok = $true; Write-Host $Matches[0] -ForegroundColor Green; break }
    }
    if (-not $ok) { Fail "topics not ready after 12 minutes" }
    Step "Workers"
    foreach ($n in $workers) {
      $null = G compute instances describe $n "--zone=$Zone" "--project=$Project"
      $m = Meta $n @{ "kafka-voters" = $voters; "kafka-bootstrap" = $bootstrap; "stream-bucket" = $Bucket; "stream-roles" = ""; "stream-env" = (Stream-Env $false); "scorer-procs" = "$Procs" } "scorer-startup.sh"
      if ($script:rc -eq 0) { $null = G compute instances add-metadata $n "--zone=$Zone" "--project=$Project" "--metadata-from-file=$m"; $o = G compute instances start $n "--zone=$Zone" "--project=$Project" }
      else {
        $o = G compute instances create $n "--project=$Project" "--zone=$Zone" "--machine-type=$WorkerType" --provisioning-model=SPOT --instance-termination-action=STOP --image-family=debian-12 --image-project=debian-cloud --boot-disk-size=20GB --boot-disk-type=hyperdisk-balanced "--service-account=$sa" --scopes=cloud-platform "--metadata-from-file=$m"
      }
      if ($script:rc -ne 0) { Fail "worker $n failed: $o" } else { Write-Host "$n up" }
    }
    Step "First boot of the workers: packages and Python dependencies"
    Start-Sleep -Seconds 270
    foreach ($n in ($workers | Select-Object -Skip 1)) { $null = G compute instances stop $n "--zone=$Zone" "--project=$Project" }
    Write-Host "Cluster ready. Next: gcp_ultimate.ps1 run" -ForegroundColor Green
  }
  { $_ -in "run", "halt" } {
    $on = ($Action -eq "run")
    $roles = @{ 1 = $(if ($on) { "producer,cve-bridge,controller" } else { "" }); 3 = $(if ($on) { "cve-consumer" } else { "" }); 4 = "" }
    foreach ($id in $brokers.Keys) {
      $m = Meta $brokers[$id] @{ "stream-roles" = $roles[$id]; "stream-env" = (Stream-Env ($id -eq 1)) } $null
      Write-Host (G compute instances add-metadata $brokers[$id] "--zone=$Zone" "--project=$Project" "--metadata-from-file=$m")
    }
    foreach ($n in $workers) {
      $m = Meta $n @{ "stream-roles" = $(if ($on) { "scorer" } else { "" }); "stream-env" = (Stream-Env $false) } $null
      Write-Host (G compute instances add-metadata $n "--zone=$Zone" "--project=$Project" "--metadata-from-file=$m")
    }
    if ($on -and $AllWorkers) {
      foreach ($n in $workers) { Write-Host (G compute instances start $n "--zone=$Zone" "--project=$Project"); if ($script:rc -ne 0) { Write-Host "$n did not start (Spot capacity?)" -ForegroundColor Red } }
    }
  }
  "status" { Write-Host (G compute instances list "--project=$Project" "--filter=name~sfumato-(kafka|scorer)" "--format=table(name,machineType.basename(),status,scheduling.provisioningModel)") }
  "stop" { foreach ($n in @($brokers.Values) + $workers) { Write-Host (G compute instances stop $n "--zone=$Zone" "--project=$Project") } }
  "start" { foreach ($n in @($brokers.Values) + $workers[0]) { Write-Host (G compute instances start $n "--zone=$Zone" "--project=$Project") } }
}
