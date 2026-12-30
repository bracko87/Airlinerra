# Run from the existing AIR-001 private test checkout. No production connection.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$psql = Join-Path $env:ProgramFiles 'PostgreSQL\17\bin\psql.exe'
if (-not (Test-Path $psql)) { throw "PostgreSQL 17 psql was not found." }
$connection = @('-h','127.0.0.1','-p','55432','-U','postgres','-d','airlinerra_air001_test','-w','-X','-v','ON_ERROR_STOP=1')
$previousPassword = $env:PGPASSWORD
$password = Read-Host 'Local PostgreSQL password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
$holder = $null
$tag = 'air001_lock_' + [Guid]::NewGuid().ToString('N')
Push-Location $root
try {
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    & $psql @connection -q -f server/sql/test-air-001-lease-operational-clearance.sql -f server/sql/test-air-001-lease-scheduler.sql -f server/sql/test-air-001-actual-closeout-compilation.sql
    if ($LASTEXITCODE -ne 0) { throw 'Regression tests failed.' }
    $holderSql = "SET application_name='$tag'; SELECT pg_advisory_lock(583729,10043); SELECT pg_sleep(60);"
    $holderArgs = ($connection -join ' ') + ' -q -c "' + $holderSql + '"'
    $holder = Start-Process -FilePath $psql -ArgumentList $holderArgs -NoNewWindow -PassThru
    $lockQuery = "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.classid=583729 AND l.objid=10043 AND l.objsubid=2 AND l.granted AND a.application_name='$tag';"
    $ready = $false
    for ($i=0; $i -lt 30; $i++) {
        $count = & $psql @connection -qAt -c $lockQuery
        if ($LASTEXITCODE -ne 0) { throw 'Could not verify independent backend.' }
        if ("$count".Trim() -eq '1') { $ready=$true; break }
        if ($holder.HasExited) { throw 'Independent backend exited prematurely.' }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) { throw 'Independent lock was not acquired.' }
    & $psql @connection -q -f server/sql/test-air-001-lease-scheduler-lock.sql
    if ($LASTEXITCODE -ne 0) { throw 'Scheduler lock regression failed.' }
    Write-Host 'PASS: AIR-001 closeout regression package completed.'
} finally {
    if ($null -ne $holder) {
        # Only terminate this uniquely named, isolated lock-holder session.
        & $psql @connection -qAt -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='$tag' AND datname='airlinerra_air001_test' AND usename='postgres';" | Out-Null
        if (-not $holder.HasExited) { Stop-Process -Id $holder.Id -ErrorAction SilentlyContinue }
    }
    $env:PGPASSWORD = $previousPassword
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $password.Dispose()
    Pop-Location
}
