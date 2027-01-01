# Prepare a dedicated local game database once, then use it for all subsequent
# starts. Hosted database is read-only; no Netlify, hosted migration or Docker.
param([int]$LocalPort = 5432)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$website = Join-Path $root 'website'
$bin = Join-Path $env:ProgramFiles 'PostgreSQL\17\bin'
$psql = Join-Path $bin 'psql.exe'
$dump = Join-Path $bin 'pg_dump.exe'
$restore = Join-Path $bin 'pg_restore.exe'
$db = 'airlinerra_world1_local'
$hosted = 'aws-1-eu-central-1.pooler.supabase.com'
$hostedUser = 'postgres.hwllkabgzaynalahvkpz'
$local = @('-h','127.0.0.1','-p',"$LocalPort",'-U','postgres','-w','-X','-v','ON_ERROR_STOP=1')
$remote = @('-h',$hosted,'-p','5432','-U',$hostedUser,'-d','postgres','-w')
$created = $false
$complete = $false
$tmp = $null
$sqlStage = $null
$original = @{}
foreach ($name in @('PGPASSWORD','PGOPTIONS','PGSSLMODE','PGCLIENTENCODING','AIRLINERRA_LOCAL_WORLD1_DATABASE_URL','AIRLINERRA_LOCAL_WORLD1_CYCLE','AIRLINERRA_LOCAL_WORLD1_POPULATED','PORT')) {
  $original[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
}
function Secret([string]$message) {
  $s = Read-Host $message -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $s.Dispose() }
}
function Run([string]$exe,[string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw ('Command failed: ' + [IO.Path]::GetFileName($exe)) }
}
function LocalMode {
  $env:PGPASSWORD = $localPassword
  $env:PGSSLMODE = 'disable'
  $env:PGOPTIONS = ''
  $env:PGCLIENTENCODING = 'UTF8'
}
try {
  foreach ($exe in @($psql,$dump,$restore)) { if (!(Test-Path $exe)) { throw "PostgreSQL 17 tools not found: $exe" } }
  & (Join-Path $bin 'pg_isready.exe') -h 127.0.0.1 -p $LocalPort
  if ($LASTEXITCODE -ne 0) { throw "Local PostgreSQL is not listening on port $LocalPort. Start the existing PostgreSQL service first." }
  # Copy SQL scripts as UTF-8/LF, independently of Windows Git autocrlf.
  # Keep the relative include structure and leave the working copy untouched.
  $sqlStage = Join-Path $env:LOCALAPPDATA ('Airlinerra\sql-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $sqlStage -Force | Out-Null
  $sqlSource = Join-Path $root 'server\sql'
  $utf8 = [System.Text.UTF8Encoding]::new($false)
  foreach ($file in @(Get-ChildItem -LiteralPath $sqlSource -Filter '*.sql' -File)) {
    $text = [IO.File]::ReadAllText($file.FullName)
    [IO.File]::WriteAllText((Join-Path $sqlStage $file.Name),$text.Replace("`r`n","`n"),$utf8)
  }
  $localPassword = Secret 'Local PostgreSQL postgres password'
  LocalMode
  $target = [string](& $psql @local -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname='$db'")
  if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL connection failed' }
  if ($target -eq '1') {
    # Never overwrite or reset an existing local game.
    $marker = [string](& $psql @local -d $db -Atc "SELECT to_regclass('airlinerra_game.local_world1_installation_v1') IS NOT NULL")
    if ($LASTEXITCODE -ne 0 -or $marker -ne 't') { throw "Existing database $db was not initialized by this launcher. It was preserved; inspect it before continuing." }
    $version = [string](& $psql @local -d $db -Atc "SELECT version FROM airlinerra_game.local_world1_installation_v1 WHERE version='AIR010'")
    if ($LASTEXITCODE -ne 0 -or $version -ne 'AIR010') { throw 'Local installation incomplete; existing data preserved' }
    $complete = $true
    Write-Host 'Using existing populated local database. No hosted export or reset.'
  } else {
    $hostedPassword = Secret 'Airlinerra hosted Supabase database password (read-only export)'
    # Private temporary directory, outside Git. Only game schemas plus UUID-only
    # foreign-key identities; never dump Auth credentials, Vault or cron.
    $tmp = Join-Path $env:LOCALAPPDATA ('Airlinerra\snapshot-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    $archive = Join-Path $tmp 'game.dump'
    $ids = Join-Path $tmp 'auth-ids.csv'
    $worlds = Join-Path $tmp 'worlds.csv'
    $env:PGPASSWORD = $hostedPassword
    $env:PGSSLMODE = 'require'
    $env:PGOPTIONS = '-c default_transaction_read_only=on'
    Write-Host 'Exporting game schemas from hosted Supabase (single connection, read-only). This can take several minutes.'
    Run $dump ($remote + @('--format=custom','--no-owner','--no-privileges','--schema=airlinerra','--schema=airlinerra_game','--exclude-table-data=airlinerra_game.owner_premium_email_reservations','--lock-wait-timeout=5s',('--file='+$archive)))
    # Export referential identities after the archive to include new accounts.
    Run $psql ($remote + @('-X','-q','-v','ON_ERROR_STOP=1','-o',$ids,'-c','COPY (SELECT id FROM auth.users) TO STDOUT WITH (FORMAT CSV)'))
    Run $psql ($remote + @('-X','-q','-v','ON_ERROR_STOP=1','-o',$worlds,'-c','COPY (SELECT id,name,state,registered_at,opens_at FROM public.airlinerra_game_worlds) TO STDOUT WITH (FORMAT CSV)'))
    $hostedPassword = $null
    LocalMode
    Write-Host 'Creating isolated local database and restoring the snapshot.'
    Run $psql ($local + @('-d','postgres','-c',"CREATE DATABASE $db"))
    $created = $true
    Run $psql ($local + @('-d',$db,'-q','-f',(Join-Path $sqlStage 'bootstrap-air-010-local-world1.sql')))
    # psql client-side copy, never server-side file access.
    $idPath = $ids.Replace('\','/').Replace("'","''")
    $worldPath = $worlds.Replace('\','/').Replace("'","''")
    Run $psql ($local + @('-d',$db,'-q','-c',"\copy auth.users(id) FROM '$idPath' WITH CSV"))
    Run $psql ($local + @('-d',$db,'-q','-c',"\copy public.airlinerra_game_worlds(id,name,state,registered_at,opens_at) FROM '$worldPath' WITH CSV"))
    Run $restore @('-h','127.0.0.1','-p',"$LocalPort",'-U','postgres','-w','-d',$db,'--no-owner','--no-privileges','--exit-on-error','--single-transaction',$archive)
    Run $psql ($local + @('-d',$db,'-q','-f',(Join-Path $sqlStage 'install-air-010-local-world1.sql')))
    $complete = $true
    Write-Host 'World 1 market open in the local copy. Hosted database unchanged.'
  }
  # Idempotent upgrade for both existing and freshly restored local games.
  Run $psql ($local + @('-d',$db,'-q','-f',(Join-Path $sqlStage 'review-air-011-hybrid-transfer.sql')))
  $env:AIRLINERRA_LOCAL_WORLD1_DATABASE_URL = 'postgresql://postgres:' + [uri]::EscapeDataString($localPassword) + '@127.0.0.1:' + $LocalPort + '/' + $db
  $env:AIRLINERRA_LOCAL_WORLD1_CYCLE = '1'
  $env:AIRLINERRA_LOCAL_WORLD1_POPULATED = '1'
  $env:PORT = '5188'
  if ($tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force; $tmp = $null }
  # The existing website and signed-in UI, not a separate test page.
  Set-Location $website
  Write-Host 'Starting the original Airlinerra website on http://localhost:5188 with isolated local World 1 data.'
  Run 'npm.cmd' @('run','dev')
} catch {
  if ($created -and !$complete) {
    # Only remove the new incomplete target created by THIS invocation.
    # A previous or successful local game database is never removed.
    LocalMode
    & $psql @local -d postgres -c "DROP DATABASE IF EXISTS $db"
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Incomplete newly created database was preserved because cleanup failed.' }
  }
  throw
} finally {
  if ($tmp -and (Test-Path -LiteralPath $tmp)) { Remove-Item -LiteralPath $tmp -Recurse -Force }
  if ($sqlStage -and (Test-Path -LiteralPath $sqlStage)) { Remove-Item -LiteralPath $sqlStage -Recurse -Force }
  foreach ($name in $original.Keys) { [Environment]::SetEnvironmentVariable($name,$original[$name],'Process') }
  $localPassword = $null
  $hostedPassword = $null
}
