# Local test of supabase/scripts/backup/tika-backup-tools.ps1 WITHOUT Supabase.
# A temporary source server (127.0.0.1:54330, random password) gets the local
# Supabase stub, both migrations, synthetic data and some non-default owners
# and privileges. Nothing connects to any Supabase project.
#
#   powershell -ExecutionPolicy Bypass -File supabase\tests\local\backup-drill-harness.ps1
#
# Backups are written under $env:TEMP and deleted at the end. ASCII only.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
. (Join-Path $repo 'supabase\scripts\backup\tika-backup-tools.ps1')

$stamp = Get-Date -Format 'yyyyMMddHHmmss'
$src = Join-Path $env:TEMP "tika-src-$stamp"
$srcData = Join-Path $src 'data'
$work = Join-Path $env:TEMP "tika-harness-$stamp"
$pw = [guid]::NewGuid().ToString('N')
$results = [ordered]@{}
$writer = $null
New-Item -ItemType Directory -Force $src, $work | Out-Null

function Start-Writer([string] $Db) {
  # Writes to auth.users and public.pets for ~30 s, committing every 50 ms.
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $TikaPgBin 'psql.exe'
  $psi.Arguments = "-X -q -d `"$Db`" -c `"do `$`$ begin for i in 1..600 loop update public.pets set updated_at = clock_timestamp(); update auth.users set updated_at = clock_timestamp(); commit; perform pg_sleep(0.05); end loop; end `$`$`""
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  Start-Sleep -Milliseconds 500
  if ($p.HasExited) { throw "writer exited early ($($p.ExitCode))" }
  return $p
}
function Stop-Writer($p) { if ($p -and -not $p.HasExited) { $p.Kill(); $p.WaitForExit() } }
function Test-Throws([scriptblock] $Action, [string] $Pattern) {
  try { & $Action | Out-Null; return $false } catch { if ("$_" -match $Pattern) { return $true } ; Write-Host "  unexpected error: $_"; return $false }
}

try {
  Set-Content (Join-Path $src 'pw.txt') $pw -Encoding ascii -NoNewline
  Invoke-TikaPg initdb @('-D', $srcData, '-U', 'postgres', '--auth=scram-sha-256', "--pwfile=$(Join-Path $src 'pw.txt')", '-E', 'UTF8', '--locale=C', '--no-instructions') | Out-Null
  Remove-Item (Join-Path $src 'pw.txt')
  Start-TikaServer -DataDir $srcData -Port 54330 -LogFile (Join-Path $src 'server.log')
  $env:PGPASSWORD = $pw
  Invoke-TikaSql 'postgresql://postgres@127.0.0.1:54330/postgres' 'create database tika_src' | Out-Null
  $db = 'postgresql://postgres@127.0.0.1:54330/tika_src'
  Invoke-TikaPg psql @($db, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', "$repo\supabase\tests\local\supabase_stub.sql") | Out-Null
  # Closer to Supabase's auth tables: updated_at and auth.identities.
  Invoke-TikaSql $db @'
alter table auth.users add column updated_at timestamptz not null default now();
create table auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null default 'email',
  identity_data jsonb not null default '{}',
  updated_at timestamptz not null default now());
'@ | Out-Null
  foreach ($f in @('20261125000000_initial_schema.sql', '20261201120000_booking_rules_hardening.sql')) {
    Invoke-TikaPg psql @($db, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', "$repo\supabase\migrations\$f") | Out-Null
  }
  # Non-default owners and privileges, including a role the drill prelude lacks.
  Invoke-TikaSql $db @'
alter table auth.users owner to supabase_auth_admin;
alter table auth.identities owner to supabase_auth_admin;
create role dashboard_user nologin;
grant select on public.services to dashboard_user;
grant select (id, name) on public.pets to dashboard_user;
alter default privileges in schema public grant select on tables to dashboard_user;
'@ | Out-Null
  Invoke-TikaSql $db @'
insert into auth.users (id, email) values
  ('e0000000-0000-4000-8000-000000000001', 'c@tika-tests.invalid'),
  ('e0000000-0000-4000-8000-000000000002', 's@tika-tests.invalid');
insert into auth.identities (user_id, identity_data) select id, jsonb_build_object('email', email) from auth.users;
update public.profiles set full_name = 'C', phone = '5550100000' where id = 'e0000000-0000-4000-8000-000000000001';
update public.profiles set full_name = 'S', role = 'staff' where id = 'e0000000-0000-4000-8000-000000000002';
insert into public.pets (id, owner_id, name, size) values ('e0000000-0000-4000-8000-0000000000a1', 'e0000000-0000-4000-8000-000000000001', 'Rex', 'small');
insert into public.bookings (customer_id, pet_id, service_id, scheduled_start, address_line, zip)
select 'e0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-0000000000a1', s.id,
       ((now() at time zone 'America/New_York')::date + 5 + time '09:00') at time zone 'America/New_York', '1 Main St', '23219'
from public.services s where s.slug = 'essential-bath';
'@ | Out-Null

  # 1. Normal backup + drill (owners and privileges restored and compared)
  $dir = Join-Path $work 'good'
  New-TikaPrivateFolder $dir
  Save-TikaDumps -Connection $db -Dir $dir
  Get-Content (Join-Path $dir 'manifest.txt') | Out-Host
  $results['1 drill passes on a good backup'] = -not (Test-Throws { Test-TikaRestore -BackupDir $dir -ExpectedPolicies 18 } '.')

  # 2. Wrong expectation must fail (no false positive)
  $results['2 wrong expected policies -> FAIL'] = Test-Throws { Test-TikaRestore -BackupDir $dir -ExpectedPolicies 17 } 'RESTORE DRILL FAILED'

  # 3. Port busy (source server on 54330): start fails, cleanup still runs
  $before = @(Get-ChildItem $env:TEMP -Directory -Filter 'tika-drill-*').Count
  $ok = Test-Throws { Test-TikaRestore -BackupDir $dir -ExpectedPolicies 18 -Port 54330 } 'pg_ctl failed'
  $results['3 start failure -> error + cleanup'] = $ok -and (@(Get-ChildItem $env:TEMP -Directory -Filter 'tika-drill-*').Count -eq $before)

  # 4. Privileges missing from the restore are detected: the catalog says
  #    dashboard_user may read services, but the restored database will not.
  $dir4 = Join-Path $work 'catalog'
  New-TikaPrivateFolder $dir4
  Copy-Item (Join-Path $dir '*') $dir4
  $catFile = Join-Path $dir4 'source-catalog.txt'
  $cat = @(Get-Content $catFile)
  $cat = $cat | ForEach-Object { if ($_ -like 'rel|public.services|*') { $_ + ' extra_role:DELETE' } else { $_ } }
  Write-TikaLines $catFile $cat
  $hash = (Get-FileHash -Algorithm SHA256 $catFile).Hash
  Write-TikaLines (Join-Path $dir4 'manifest.txt') (Get-Content (Join-Path $dir4 'manifest.txt') | ForEach-Object { if ($_ -like '*  source-catalog.txt') { "$hash  source-catalog.txt" } else { $_ } })
  $results['4 privilege difference -> FAIL'] = Test-Throws { Test-TikaRestore -BackupDir $dir4 -ExpectedPolicies 18 } 'RESTORE DRILL FAILED'

  # 5. Tampered dump must be refused
  Add-Content (Join-Path $dir4 'tika-auth.dump') 'x'
  $results['5 tampered dump -> refused'] = Test-Throws { Test-TikaRestore -BackupDir $dir4 -ExpectedPolicies 18 } 'Checksum mismatch'

  # 6. Live comparison: unchanged -> OK; after a write -> refused
  $results['6a live unchanged -> OK'] = -not (Test-Throws { Compare-TikaLive -BackupDir $dir -LocalConnection $db -RequireUnchanged } '.')
  Invoke-TikaSql $db "update public.services set updated_at = clock_timestamp() where slug = 'essential-bath'" | Out-Null
  $results['6b live data changed -> refused'] = Test-Throws { Compare-TikaLive -BackupDir $dir -LocalConnection $db -RequireUnchanged } 'changed since the backup'
  Invoke-TikaSql $db 'revoke select on public.services from dashboard_user' | Out-Null
  Compare-TikaLive -BackupDir $dir -LocalConnection $db   # lists data + privilege differences

  # 7. Writes during the backup: refused; the dumps themselves stay consistent
  $writer = Start-Writer $db
  $dir7 = Join-Path $work 'writes'
  New-TikaPrivateFolder $dir7
  $results['7a writes during backup -> refused'] = Test-Throws { Save-TikaDumps -Connection $db -Dir $dir7 } 'write freeze is not in effect'
  $dir7b = Join-Path $work 'writes-allowed'
  New-TikaPrivateFolder $dir7b
  Save-TikaDumps -Connection $db -Dir $dir7b -AllowConcurrentWrites
  Stop-Writer $writer; $writer = $null
  $results['7b snapshot: both dumps match one instant'] = (Get-Content (Join-Path $dir7b 'backup-info.txt')) -contains 'writes_during_backup=True' -and
    -not (Test-Throws { Test-TikaRestore -BackupDir $dir7b -ExpectedPolicies 18 } '.')

  # 8. Production guard (no connection is attempted)
  $results['8 production guard'] = Test-Throws { Backup-TikaDatabase -Label x -ProjectRef $TikaProductionRef -PoolerHost 'unused.invalid' } 'MAIN project'

  # 9. Backup folder permissions
  $acl = (Get-Acl $dir).Access | ForEach-Object { "$($_.IdentityReference)" } | Sort-Object -Unique
  $results['9 backup folder only for the current user'] = (@($acl).Count -eq 1) -and ($acl -match [regex]::Escape($env:USERNAME))
} finally {
  Stop-Writer $writer
  if (Test-Path (Join-Path $srcData 'postmaster.pid')) { Invoke-TikaPg pg_ctl @('-D', $srcData, '-m', 'fast', '-w', 'stop') -AllowFailure | Out-Null }
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item $src, $work -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host ''
Write-Host '=== HARNESS ==='
$results.GetEnumerator() | ForEach-Object { Write-Host ("  {0,-5} {1}" -f $(if ($_.Value) { 'PASS' } else { 'FAIL' }), $_.Key) }
$left = @(Get-ChildItem $env:TEMP -Directory | Where-Object { $_.Name -match '^tika-(drill|src|harness)-' }).Count
Write-Host "  leftover temporary folders: $left"
if (($results.Values -contains $false) -or $left -gt 0) { exit 1 }
