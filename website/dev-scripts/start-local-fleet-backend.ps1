# Windows owner development. Credentials remain in this process only.
$ErrorActionPreference = 'Stop'
$previousUrl = $env:AIRLINERRA_LOCAL_DATABASE_URL
$previousMode = $env:AIRLINERRA_LOCAL_FLEET_BACKEND
try {
    if (-not $env:AIRLINERRA_LOCAL_DATABASE_URL) {
        $password = Read-Host 'Airlinerra Supabase database password (not displayed)' -AsSecureString
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
        try {
            $escaped = [Uri]::EscapeDataString([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
            $env:AIRLINERRA_LOCAL_DATABASE_URL = 'postgresql://postgres.hwllkabgzaynalahvkpz:' + $escaped + '@aws-1-eu-central-1.pooler.supabase.com:5432/postgres'
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
            Remove-Variable escaped,password -ErrorAction SilentlyContinue
        }
    }
    # Lease-only mode keeps the proven cash, credit and fleet-read Edge routes.
    if ($env:AIRLINERRA_LOCAL_LEASE_BACKEND -eq '1') {
        $env:AIRLINERRA_LOCAL_FLEET_BACKEND = '0'
    } else {
        $env:AIRLINERRA_LOCAL_FLEET_BACKEND = '1'
    }
    & npm.cmd run dev
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    $env:AIRLINERRA_LOCAL_DATABASE_URL = $previousUrl
    $env:AIRLINERRA_LOCAL_FLEET_BACKEND = $previousMode
}

