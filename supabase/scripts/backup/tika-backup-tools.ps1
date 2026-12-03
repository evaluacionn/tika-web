# =====================================================================
# TIKA - backup and restore-drill helpers (Windows PowerShell 5.1+)
#
#   . .\supabase\scripts\backup\tika-backup-tools.ps1
#   $dir = Backup-TikaDatabase -Label tika-test -ProjectRef <ref> -PoolerHost <host>
#   Test-TikaRestore -BackupDir $dir -ExpectedPolicies 18
#   Compare-TikaLive -BackupDir $dir -ProjectRef <ref> -PoolerHost <host> -RequireUnchanged
#
# Uses the PostgreSQL 17 binaries in C:\Program Files\PostgreSQL\17\bin.
# Passwords are read hidden, kept only in this process and removed after use.
# This file contains no credentials. Keep it ASCII only (PowerShell 5.1).
#
# WHAT THE BACKUP CONTAINS (one folder, private to the current user)
#   tika-app.dump          schemas public + private: structure, data, functions,
#                          triggers, policies, owners and privileges.
#   tika-auth.dump         auth.users + auth.identities (structure, data, owner,
#                          privileges and the triggers TIKA defines on
#                          auth.users). CONTAINS PASSWORD HASHES: sensitive.
#   source-fingerprint.txt rows and last change per table (UTC).
#   source-catalog.txt     owners, privileges (also column and default
#                          privileges), RLS flags, SECURITY DEFINER and
#                          search_path of functions, policies, triggers and
#                          the roles they reference.
#   backup-info.txt        server version and snapshot time.
#   manifest.txt           SHA-256 of every file above.
#
# CONSISTENCY
#   A psql session opens a REPEATABLE READ, READ ONLY transaction and exports
#   its snapshot. Both pg_dump runs (--snapshot) and the fingerprint/catalog
#   queries use that same snapshot: they all see the database at a single
#   instant, even if something writes meanwhile. After the dumps a live
#   fingerprint is compared with the snapshot one: a difference means the
#   write freeze is not in effect and the backup is refused.
#
# NOT INCLUDED (limitations)
#   * Other auth tables that reference auth.users: sessions, refresh_tokens,
#     mfa_* , one_time_tokens, flow_state, sso/saml. After a full restore
#     users sign in again; pending confirmation / recovery links and any MFA
#     enrolment are lost (TIKA does not use MFA).
#   * auth.audit_log_entries, Storage (unused), Auth settings (screenshots).
#   * auth.users belongs to Supabase Auth (GoTrue). In a real Supabase
#     project its structure already exists and may differ between versions:
#     only its DATA would be restored there, never its structure.
#   * Global objects (roles, role passwords, database settings) are not in
#     the dumps; Supabase creates them in every project.
#
# THE DRILL
#   Restores both dumps into a temporary local PostgreSQL 17 (127.0.0.1,
#   random one-time password, deleted afterwards) WITH owners and privileges:
#   the roles the dumps reference are created first (NOLOGIN). It then checks
#   data (fingerprint), integrity, policies, auth triggers, and that owners /
#   privileges / RLS / SECURITY DEFINER / policies / triggers are IDENTICAL
#   to source-catalog.txt. Nothing is ever restored into Supabase.
# =====================================================================

$TikaPgBin = 'C:\Program Files\PostgreSQL\17\bin'
$TikaProductionRef = 'mqpvmaebgycmzqbmbzym'

# One line per table: name, row count, last change (UTC).
$TikaFingerprintSql = @'
select 'auth.identities', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from auth.identities
union all select 'auth.users', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from auth.users
union all select 'public.booking_price_adjustments', count(*), coalesce(to_char(max(adjusted_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.booking_price_adjustments
union all select 'public.booking_staff_notes', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.booking_staff_notes
union all select 'public.booking_status_history', count(*), coalesce(to_char(max(changed_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.booking_status_history
union all select 'public.bookings', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.bookings
union all select 'public.pets', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.pets
union all select 'public.profiles', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.profiles
union all select 'public.services', count(*), coalesce(to_char(max(updated_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), '-') from public.services
order by 1;
'@

# Owners and privileges of everything the dumps contain. Run with
# search_path = pg_catalog so every name is schema-qualified. Grantors are
# not listed (they depend on who ran each GRANT), grantees and options are.
# {ACL:expr:kind:owner} expands to the privileges of expr; kind '-' means
# "no implicit default" (column and default privileges).
$TikaCatalogTemplate = @'
with
ext as (select classid, objid from pg_depend where deptype = 'e'),
nsp as (select oid, nspname, nspowner, nspacl from pg_namespace where nspname in ('public', 'private')),
rels as (
  select c.oid, n.nspname || '.' || c.relname as name, c.relkind::text as kind, c.relowner, c.relacl,
         c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
    and not exists (select 1 from ext where ext.classid = 'pg_class'::regclass and ext.objid = c.oid)
),
cols as (
  select r.name || '.' || a.attname as name, a.attacl
  from pg_attribute a join rels r on r.oid = a.attrelid
  where a.attnum > 0 and not a.attisdropped and a.attacl is not null
),
fns as (
  select p.oid::regprocedure::text as sig, p.prokind::text as kind, p.proowner, p.proacl, p.prosecdef,
         coalesce(array_to_string(p.proconfig, ';'), '-') as config
  from pg_proc p join nsp n on n.oid = p.pronamespace
  where not exists (select 1 from ext where ext.classid = 'pg_proc'::regclass and ext.objid = p.oid)
),
typs as (
  select t.oid::regtype::text as name, t.typowner, t.typacl
  from pg_type t join nsp n on n.oid = t.typnamespace
  where t.typtype in ('e', 'd')
    and not exists (select 1 from ext where ext.classid = 'pg_type'::regclass and ext.objid = t.oid)
),
defacls as (
  select d.defaclrole, n.nspname, d.defaclobjtype::text as objtype, d.defaclacl
  from pg_default_acl d join nsp n on n.oid = d.defaclnamespace
),
pols as (
  select r.name as tbl, p.polname, p.polcmd::text as cmd, p.polpermissive, p.polroles,
         coalesce(pg_get_expr(p.polqual, p.polrelid), '-') as qual,
         coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-') as wcheck
  from pg_policy p join rels r on r.oid = p.polrelid
),
acls(a) as (
  select nspacl from nsp union all select relacl from rels union all select proacl from fns
  union all select typacl from typs union all select attacl from cols union all select defaclacl from defacls
),
roleids(r) as (
  select nspowner from nsp union select relowner from rels union select proowner from fns
  union select typowner from typs union select defaclrole from defacls
  union select unnest(polroles) from pols
  union select (aclexplode(a)).grantee from acls where a is not null
  union select (aclexplode(a)).grantor from acls where a is not null
),
lines(line) as (
  select 'schema|' || nspname || '|owner=' || pg_get_userbyid(nspowner) || '|acl=' || {ACL:nspacl:n:nspowner} from nsp
  union all
  select 'rel|' || name || '|' || kind || '|owner=' || pg_get_userbyid(relowner) || '|rls=' || relrowsecurity
         || '|force=' || relforcerowsecurity || '|acl=' || {ACL:relacl:r:relowner} from rels where kind <> 'S'
  union all
  select 'rel|' || name || '|S|owner=' || pg_get_userbyid(relowner) || '|acl=' || {ACL:relacl:s:relowner} from rels where kind = 'S'
  union all
  select 'col|' || name || '|acl=' || {ACL:attacl:-:0} from cols
  union all
  select 'fn|' || sig || '|' || kind || '|owner=' || pg_get_userbyid(proowner) || '|secdef=' || prosecdef
         || '|config=' || config || '|acl=' || {ACL:proacl:f:proowner} from fns
  union all
  select 'type|' || name || '|owner=' || pg_get_userbyid(typowner) || '|acl=' || {ACL:typacl:T:typowner} from typs
  union all
  select 'defacl|' || pg_get_userbyid(defaclrole) || '|' || nspname || '|' || objtype || '|acl=' || {ACL:defaclacl:-:0} from defacls
  union all
  select 'policy|' || tbl || '|' || polname || '|' || cmd || '|permissive=' || polpermissive || '|to='
         || (select string_agg(case when x = 0 then 'PUBLIC' else pg_get_userbyid(x) end, ',' order by case when x = 0 then 'PUBLIC' else pg_get_userbyid(x)::text end collate "C") from unnest(polroles) x)
         || '|using=' || qual || '|check=' || wcheck from pols
  union all
  select 'trigger|' || r.name || '|' || t.tgname || '|enabled=' || t.tgenabled::text || '|' || pg_get_triggerdef(t.oid)
  from pg_trigger t join rels r on r.oid = t.tgrelid where not t.tgisinternal
  union all
  select 'role|' || pg_get_userbyid(r) from roleids where r <> 0
)
select replace(replace(line, chr(13), ' '), chr(10), ' ') from lines order by line collate "C";
'@
$TikaCatalogSql = [regex]::Replace($TikaCatalogTemplate, '\{ACL:([a-z]+):([-a-zA-Z]):([a-z0-9]+)\}', {
    param($m)
    $acl = $m.Groups[1].Value; $kind = $m.Groups[2].Value; $owner = $m.Groups[3].Value
    $source = if ($kind -eq '-') { "coalesce($acl, '{}'::aclitem[])" } else { "coalesce($acl, acldefault('$kind', $owner))" }
    "(select coalesce(string_agg(x, ' ' order by x collate `"C`"), '-') from (select case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end || ':' || e.privilege_type || case when e.is_grantable then '*' else '' end as x from aclexplode($source) e) s)"
  })

# What the dumps need from Supabase, recreated in the temporary server.
# Further roles referenced by the dumps are created from source-catalog.txt.
$TikaDrillPrelude = @'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;
create role authenticator nologin;
create schema auth;
create schema extensions;
create extension btree_gist with schema extensions;
create function auth.uid() returns uuid language sql stable
as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
'@

$TikaBackupFiles = @('tika-app.dump', 'tika-auth.dump', 'source-fingerprint.txt', 'source-catalog.txt', 'backup-info.txt')

# Runs a PostgreSQL tool and ALWAYS checks its exit code (unless -AllowFailure).
function Invoke-TikaPg {
  param(
    [Parameter(Mandatory)] [string] $Tool,
    [Parameter(Mandatory)] [string[]] $Arguments,
    [switch] $AllowFailure
  )
  $exe = Join-Path $TikaPgBin "$Tool.exe"
  if (-not (Test-Path $exe)) { throw "Not found: $exe" }
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'   # stderr lines must not abort before the exit code is read
  try {
    $raw = & $exe @Arguments 2>&1
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  $result = [pscustomobject]@{
    Code   = $code
    Stdout = @($raw | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
    Stderr = @($raw | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
  }
  if ($code -ne 0 -and -not $AllowFailure) {
    throw "$Tool failed (exit $code): $(($result.Stderr + $result.Stdout) -join ' | ')"
  }
  return $result
}

# Starts a temporary server. pg_ctl is NOT run through a pipe: on Windows the
# server inherits the pipe and the caller would wait forever for it to close.
function Start-TikaServer {
  param([Parameter(Mandatory)] [string] $DataDir, [Parameter(Mandatory)] [int] $Port, [Parameter(Mandatory)] [string] $LogFile)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $TikaPgBin 'pg_ctl.exe'
  $psi.Arguments = "-D `"$DataDir`" -o `"-p $Port -c listen_addresses=127.0.0.1`" -l `"$LogFile`" -w -t 60 start"
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  if (-not $p.WaitForExit(90000)) { try { $p.Kill() } catch {} ; throw "pg_ctl failed: start timed out (see $LogFile)" }
  if ($p.ExitCode -ne 0) { throw "pg_ctl failed (exit $($p.ExitCode)): the server did not start on port $Port (see $LogFile)" }
}

# Runs SQL (statements in $Before first, same session) and returns the rows.
# The SQL goes through a temporary file: PowerShell 5.1 drops double quotes
# inside arguments passed to native programs (e.g. collate "C").
function Invoke-TikaSql {
  param([Parameter(Mandatory)] [string] $Connection, [Parameter(Mandatory)] [string] $Sql, [string[]] $Before = @())
  $psqlArgs = @($Connection, '-X', '-q', '-A', '-t', '-F', ',', '-v', 'ON_ERROR_STOP=1')
  foreach ($b in $Before) {
    if ($b.Contains('"')) { throw 'Invoke-TikaSql: -Before statements cannot contain double quotes.' }
    $psqlArgs += @('-c', $b)
  }
  $file = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($file, $Sql)   # UTF-8 without BOM
    return (Invoke-TikaPg psql ($psqlArgs + @('-f', $file))).Stdout
  } finally {
    Remove-Item $file -Force -ErrorAction SilentlyContinue
  }
}

function Get-TikaCatalog {
  param([Parameter(Mandatory)] [string] $Connection, [string] $SnapshotId)
  $before = @()
  if ($SnapshotId) { $before = @('begin transaction isolation level repeatable read, read only', "set transaction snapshot '$SnapshotId'") }
  return @(Invoke-TikaSql $Connection $TikaCatalogSql -Before ($before + @('set search_path = pg_catalog')))
}

function Get-TikaFingerprint {
  param([Parameter(Mandatory)] [string] $Connection, [string] $SnapshotId)
  $before = @()
  if ($SnapshotId) { $before = @('begin transaction isolation level repeatable read, read only', "set transaction snapshot '$SnapshotId'") }
  $rows = @(Invoke-TikaSql $Connection $TikaFingerprintSql -Before $before)
  if ($rows.Count -ne 9) { throw "Unexpected fingerprint ($($rows.Count) lines)." }
  return $rows
}

# Backup folder readable only by the current user, outside synced folders.
function New-TikaPrivateFolder {
  param([Parameter(Mandatory)] [string] $Path)
  if ($Path -match 'OneDrive|Dropbox|Google Drive') { throw "Refusing a cloud-synced folder: $Path" }
  New-Item -ItemType Directory -Force $Path | Out-Null
  $null = & icacls $Path /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F"
  if ($LASTEXITCODE -ne 0) { throw "Could not restrict permissions on $Path" }
}

function Write-TikaLines {
  param([Parameter(Mandatory)] [string] $Path, [string[]] $Lines)
  [IO.File]::WriteAllLines($Path, [string[]]$Lines)   # UTF-8 without BOM
}

# Opens the session that holds the shared snapshot. It stays open (idle in a
# read-only transaction) until Close-TikaSnapshot.
function Open-TikaSnapshot {
  param([Parameter(Mandatory)] [string] $Connection, [Parameter(Mandatory)] [string] $WorkDir)
  $idFile = Join-Path $WorkDir 'snapshot.id'
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $TikaPgBin 'psql.exe'
  $psi.Arguments = "-X -q -A -t -v ON_ERROR_STOP=1 -d `"$Connection`""
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  $holder = [pscustomobject]@{ Process = $p; Id = $null; IdFile = $idFile
    Out = $p.StandardOutput.ReadToEndAsync(); Err = $p.StandardError.ReadToEndAsync() }
  try {
    $p.StandardInput.WriteLine('set idle_in_transaction_session_timeout = 0;')
    $p.StandardInput.WriteLine('begin transaction isolation level repeatable read, read only;')
    $p.StandardInput.WriteLine("select pg_export_snapshot() \g '$($idFile -replace '\\', '/')'")
    $p.StandardInput.Flush()
    $deadline = (Get-Date).AddSeconds(60)
    while (-not $holder.Id) {
      if ($p.HasExited) { throw "Could not open the snapshot session (exit $($p.ExitCode)): $($holder.Err.Result)" }
      if ((Get-Date) -gt $deadline) { throw 'Timed out waiting for the snapshot session.' }
      $text = $null
      try { $text = [IO.File]::ReadAllText($idFile) } catch {}
      if ($text -match '^([0-9A-F]+-[0-9A-F]+-[0-9]+)\r?\n') { $holder.Id = $Matches[1] } else { Start-Sleep -Milliseconds 200 }
    }
  } catch {
    Close-TikaSnapshot $holder -Abort
    throw
  }
  return $holder
}

function Close-TikaSnapshot {
  param([Parameter(Mandatory)] $Holder, [switch] $Abort)
  $p = $Holder.Process
  try {
    if (-not $p.HasExited) {
      if (-not $Abort) { $p.StandardInput.WriteLine('commit;'); $p.StandardInput.WriteLine('\q') }
      $p.StandardInput.Close()
      if (-not $p.WaitForExit(30000)) { throw 'The snapshot session did not close.' }
    }
    if (-not $Abort -and $p.ExitCode -ne 0) {
      throw "The snapshot session failed (exit $($p.ExitCode)): $($Holder.Err.Result)"
    }
  } finally {
    if (-not $p.HasExited) { try { $p.Kill() } catch {} }
    Remove-Item $Holder.IdFile -ErrorAction SilentlyContinue
  }
}

# Dumps + fingerprint + catalog from ONE snapshot, then manifest.
# -AllowConcurrentWrites exists only for the local harness: a real backup is
# refused if anything was written while it ran.
function Save-TikaDumps {
  param([Parameter(Mandatory)] [string] $Connection, [Parameter(Mandatory)] [string] $Dir, [switch] $AllowConcurrentWrites)
  $app = Join-Path $Dir 'tika-app.dump'
  $auth = Join-Path $Dir 'tika-auth.dump'

  $holder = Open-TikaSnapshot -Connection $Connection -WorkDir $Dir
  try {
    $snap = $holder.Id
    $info = @(Invoke-TikaSql $Connection "select 'server_version=' || current_setting('server_version') union all select 'snapshot_time_utc=' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD`"T`"HH24:MI:SS') union all select 'database=' || current_database()" -Before @('begin transaction isolation level repeatable read, read only', "set transaction snapshot '$snap'"))
    $fingerprint = Get-TikaFingerprint $Connection -SnapshotId $snap
    $catalog = Get-TikaCatalog $Connection -SnapshotId $snap
    Invoke-TikaPg pg_dump @('--dbname', $Connection, "--snapshot=$snap", '--schema=public', '--schema=private', '--format=custom', '--file', $app) | Out-Null
    Invoke-TikaPg pg_dump @('--dbname', $Connection, "--snapshot=$snap", '--table=auth.users', '--table=auth.identities', '--format=custom', '--file', $auth) | Out-Null
  } catch {
    Close-TikaSnapshot $holder -Abort
    throw
  }
  Close-TikaSnapshot $holder

  # Write freeze: nothing may have changed between the snapshot and now.
  $live = Get-TikaFingerprint $Connection
  $changed = [bool](Compare-Object $fingerprint $live)
  if ($changed -and -not $AllowConcurrentWrites) {
    throw 'Writes happened while the backup ran: the write freeze is not in effect. The dumps are consistent, but stop all writes and run the backup again.'
  }

  $pgDumpVersion = (Invoke-TikaPg pg_dump @('--version')).Stdout -join ' '
  Write-TikaLines (Join-Path $Dir 'source-fingerprint.txt') $fingerprint
  Write-TikaLines (Join-Path $Dir 'source-catalog.txt') $catalog
  Write-TikaLines (Join-Path $Dir 'backup-info.txt') ($info + @("pg_dump=$pgDumpVersion", "writes_during_backup=$changed"))

  # Contents of the dumps (TOC), checked without restoring.
  $appToc = (Invoke-TikaPg pg_restore @('--list', $app)).Stdout
  $authToc = (Invoke-TikaPg pg_restore @('--list', $auth)).Stdout
  $summary = [ordered]@{
    'app TABLE DATA'  = @($appToc | Select-String ' TABLE DATA ').Count
    'app POLICY'      = @($appToc | Select-String ' POLICY ').Count
    'app ACL'         = @($appToc | Select-String ' ACL ').Count
    'app FUNCTION'    = @($appToc | Select-String ' FUNCTION ').Count
    'auth TABLE DATA' = @($authToc | Select-String ' TABLE DATA ').Count
    'auth TRIGGER'    = @($authToc | Select-String ' TRIGGER ').Count
    'catalog lines'   = $catalog.Count
  }
  if ($summary['app TABLE DATA'] -lt 7 -or $summary['app ACL'] -lt 1 -or $summary['auth TABLE DATA'] -ne 2 -or $catalog.Count -lt 1) {
    throw "Incomplete dump contents: $(($summary.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', ')"
  }

  $manifest = @(Get-FileHash -Algorithm SHA256 ($TikaBackupFiles | ForEach-Object { Join-Path $Dir $_ }) | ForEach-Object { "$($_.Hash)  $(Split-Path $_.Path -Leaf)" })
  $manifest += ($summary.GetEnumerator() | ForEach-Object { "# $($_.Key): $($_.Value)" })
  Write-TikaLines (Join-Path $Dir 'manifest.txt') $manifest
}

function Get-TikaConnection {
  param([string] $ProjectRef, [string] $PoolerHost, [switch] $AllowProduction)
  if ($ProjectRef -eq $TikaProductionRef -and -not $AllowProduction) {
    throw 'This is the MAIN project. Re-run with -AllowProduction only when the production operation is authorised.'
  }
  if ($ProjectRef -notmatch '^[a-z0-9]{20}$') { throw 'ProjectRef: the 20-character project reference.' }
  if ($PoolerHost -notmatch '^[A-Za-z0-9.-]+$') { throw 'PoolerHost: host name only (no user, password or port).' }
  return "postgresql://postgres.$ProjectRef@${PoolerHost}:5432/postgres?sslmode=require"
}

# Runs $Action with PGPASSWORD set from a hidden prompt, then restores it.
function Invoke-TikaWithPassword {
  param([Parameter(Mandatory)] [string] $Prompt, [Parameter(Mandatory)] [scriptblock] $Action)
  $previousPassword = $env:PGPASSWORD
  try {
    $sec = Read-Host $Prompt -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try {
      $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    & $Action
  } finally {
    if ($null -eq $previousPassword) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue } else { $env:PGPASSWORD = $previousPassword }
  }
}

function Backup-TikaDatabase {
  param(
    [Parameter(Mandatory)] [string] $Label,        # e.g. tika-test, prod-pre-m2
    [Parameter(Mandatory)] [string] $ProjectRef,
    [Parameter(Mandatory)] [string] $PoolerHost,   # Dashboard -> Connect -> Session pooler (host only)
    [switch] $AllowProduction
  )
  $connection = Get-TikaConnection -ProjectRef $ProjectRef -PoolerHost $PoolerHost -AllowProduction:$AllowProduction
  if ($Label -notmatch '^[a-z0-9-]+$') { throw 'Label: lowercase letters, digits and hyphens only.' }
  $dir = Join-Path $HOME ('tika-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$Label")
  New-TikaPrivateFolder $dir
  Invoke-TikaWithPassword "Database password for $Label ($ProjectRef)" { Save-TikaDumps -Connection $connection -Dir $dir }

  Get-ChildItem $dir | Select-Object Name, Length | Format-Table -AutoSize | Out-Host
  Get-Content (Join-Path $dir 'backup-info.txt') | Out-Host
  Write-Host "Backup folder: $dir"
  return [string]$dir
}

# Live database vs. a backup: data fingerprint and owners/privileges catalog.
#  -RequireUnchanged (before the preflight / migration): throws on any difference.
#  Without it (after the migration or a rollback): lists the differences.
function Compare-TikaLive {
  param(
    [Parameter(Mandatory)] [string] $BackupDir,
    [string] $ProjectRef,
    [string] $PoolerHost,
    [switch] $AllowProduction,
    [switch] $RequireUnchanged,
    [string] $LocalConnection   # local harness only (uses the current PGPASSWORD)
  )
  Test-TikaManifest $BackupDir
  $savedData = @(Get-Content (Join-Path $BackupDir 'source-fingerprint.txt'))
  $savedCatalog = @(Get-Content (Join-Path $BackupDir 'source-catalog.txt'))
  $read = { [pscustomobject]@{ Data = (Get-TikaFingerprint $connection); Catalog = (Get-TikaCatalog $connection) } }
  if ($LocalConnection) {
    if ($LocalConnection -notmatch '@127\.0\.0\.1:') { throw 'LocalConnection is only for a server on 127.0.0.1.' }
    $connection = $LocalConnection
    $live = & $read
  } else {
    $connection = Get-TikaConnection -ProjectRef $ProjectRef -PoolerHost $PoolerHost -AllowProduction:$AllowProduction
    $live = Invoke-TikaWithPassword "Database password ($ProjectRef)" $read
  }
  $dataDiff = @(Compare-Object $savedData $live.Data)
  $catalogDiff = @(Compare-Object $savedCatalog $live.Catalog)
  Write-Host ''
  Write-Host "=== LIVE vs BACKUP ($(Split-Path $BackupDir -Leaf)) ==="
  Write-Host ("  {0,-4} Data unchanged since the backup" -f $(if ($dataDiff.Count -eq 0) { 'OK' } else { 'DIFF' }))
  Write-Host ("  {0,-4} Owners / privileges / policies / triggers unchanged" -f $(if ($catalogDiff.Count -eq 0) { 'OK' } else { 'DIFF' }))
  foreach ($d in $dataDiff + $catalogDiff) {
    Write-Host ("    {0} {1}" -f $(if ($d.SideIndicator -eq '<=') { 'backup:' } else { 'live:  ' }), $d.InputObject)
  }
  if ($RequireUnchanged -and ($dataDiff.Count + $catalogDiff.Count) -gt 0) {
    throw 'The database changed since the backup: do not migrate. Find the cause, then take a new backup.'
  }
}

function Test-TikaManifest {
  param([Parameter(Mandatory)] [string] $BackupDir)
  $manifestFile = Join-Path $BackupDir 'manifest.txt'
  if (-not (Test-Path $manifestFile)) { throw "No manifest in $BackupDir" }
  $manifest = Get-Content $manifestFile
  foreach ($name in $TikaBackupFiles) {
    $file = Join-Path $BackupDir $name
    if (-not (Test-Path $file)) { throw "Missing $name (backup made with an older version of these tools?): run Backup-TikaDatabase again." }
    $hash = (Get-FileHash -Algorithm SHA256 $file).Hash
    if (-not ($manifest -contains "$hash  $name")) { throw "Checksum mismatch: $file" }
  }
}

function Test-TikaRestore {
  param(
    [Parameter(Mandatory)] [string] $BackupDir,
    [Parameter(Mandatory)] [int] $ExpectedPolicies,   # 18 with migration 2 (tika-test), 17 without (production today)
    [int] $Port = 54329
  )
  $app = Join-Path $BackupDir 'tika-app.dump'
  $auth = Join-Path $BackupDir 'tika-auth.dump'
  $log = Join-Path $BackupDir 'restore-drill.log'

  # 0. The files are the ones described in the manifest.
  Test-TikaManifest $BackupDir
  $source = @(Get-Content (Join-Path $BackupDir 'source-fingerprint.txt'))
  $sourceCatalog = @(Get-Content (Join-Path $BackupDir 'source-catalog.txt'))

  $drill = Join-Path $env:TEMP ('tika-drill-' + (Get-Date -Format 'yyyyMMddHHmmss'))
  $data = Join-Path $drill 'data'
  $pwFile = Join-Path $drill 'pw.txt'
  $tempPassword = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  $previousPassword = $env:PGPASSWORD
  $passed = $false
  Write-TikaLines $log @("Restore drill $(Get-Date -Format s) - $BackupDir")

  try {
    New-Item -ItemType Directory -Force $drill | Out-Null
    # Temporary server: password authentication, 127.0.0.1 only, port $Port, no Windows service.
    Set-Content -Path $pwFile -Value $tempPassword -Encoding ascii -NoNewline
    Invoke-TikaPg initdb @('-D', $data, '-U', 'postgres', '--auth=scram-sha-256', "--pwfile=$pwFile", '-E', 'UTF8', '--locale=C', '--no-instructions') | Out-Null
    Remove-Item $pwFile -Force
    Start-TikaServer -DataDir $data -Port $Port -LogFile (Join-Path $drill 'server.log')

    $env:PGPASSWORD = $tempPassword
    $base = "postgresql://postgres@127.0.0.1:$Port"
    Invoke-TikaSql "$base/postgres" 'create database tika_drill' | Out-Null
    $target = "$base/tika_drill"
    Invoke-TikaSql $target $TikaDrillPrelude | Out-Null

    # Roles referenced by owners, privileges and policies (NOLOGIN, no password),
    # and the original owner of schema public (its CREATE entry is skipped below).
    $roles = @($sourceCatalog | Where-Object { $_ -like 'role|*' } | ForEach-Object { $_.Substring(5) })
    $roleSql = ($roles | ForEach-Object {
        $lit = $_.Replace("'", "''")
        "do `$r`$ begin if not exists (select 1 from pg_roles where rolname = '$lit') then execute format('create role %I nologin', '$lit'); end if; end `$r`$;"
      }) -join "`n"
    if ($roleSql) { Invoke-TikaSql $target $roleSql | Out-Null }
    $publicOwner = $sourceCatalog | Where-Object { $_ -like 'schema|public|owner=*' } | ForEach-Object { ($_ -split '\|')[2].Substring(6) }
    if ($publicOwner) { Invoke-TikaSql $target "do `$o`$ begin execute format('alter schema public owner to %I', '$($publicOwner.Replace("'", "''"))'); end `$o`$;" | Out-Null }

    # The schema "public" already exists in a new database: skip its CREATE entry.
    $appList = Join-Path $drill 'app.list'
    $toc = (Invoke-TikaPg pg_restore @('--list', $app)).Stdout | Where-Object { $_ -notmatch ' SCHEMA - public ' }
    Write-TikaLines $appList $toc

    # Structure, then data (no triggers exist yet), then keys / FKs / triggers /
    # policies / privileges. auth post-data goes first: it creates the primary
    # key of auth.users that public.profiles references; its triggers call
    # private.* functions, which already exist (pre-data of the app dump).
    $steps = @(
      @('pre-data', $auth, $null), @('pre-data', $app, $appList),
      @('data', $auth, $null), @('data', $app, $appList),
      @('post-data', $auth, $null), @('post-data', $app, $appList)
    )
    foreach ($s in $steps) {
      $restoreArgs = @('--dbname', $target, '--exit-on-error', '--section', $s[0])
      if ($s[2]) { $restoreArgs += @('--use-list', $s[2]) }
      $r = Invoke-TikaPg pg_restore ($restoreArgs + $s[1]) -AllowFailure
      Add-Content $log "== $($s[0]) $(Split-Path $s[1] -Leaf): exit $($r.Code)" -Encoding utf8
      $r.Stderr | Add-Content $log -Encoding utf8
      if ($r.Code -ne 0) { throw "pg_restore failed at $($s[0]) $(Split-Path $s[1] -Leaf): $($r.Stderr -join ' | ')" }
    }

    # Checks - every one must hold.
    $restored = @(Get-TikaFingerprint $target)
    $countsOk = ($source.Count -eq 9) -and -not (Compare-Object $source $restored)
    $restoredCatalog = @(Get-TikaCatalog $target)
    $catalogDiff = @(Compare-Object $sourceCatalog $restoredCatalog)
    $orphans = [int](Invoke-TikaSql $target 'select count(*) from public.profiles p left join auth.users u on u.id = p.id where u.id is null')
    $notValid = [int](Invoke-TikaSql $target 'select count(*) from pg_constraint where not convalidated')
    $policies = [int](Invoke-TikaSql $target "select count(*) from pg_policies where schemaname = 'public'")
    $authTriggers = [int](Invoke-TikaSql $target "select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal")
    $fks = [int](Invoke-TikaSql $target "select count(*) from pg_constraint where contype = 'f' and connamespace in ('public'::regnamespace, 'auth'::regnamespace)")
    $secdef = @($restoredCatalog | Where-Object { $_ -like 'fn|*|secdef=true|*' })
    $secdefNotPostgres = @($secdef | Where-Object { $_ -notlike '*|owner=postgres|*' })

    $checks = [ordered]@{
      'Row counts and change markers identical to the source'                = $countsOk
      'Owners, privileges, RLS, policies, triggers identical to the source' = ($catalogDiff.Count -eq 0) -and ($sourceCatalog.Count -gt 0)
      'SECURITY DEFINER functions owned by postgres'                         = ($secdef.Count -gt 0) -and ($secdefNotPostgres.Count -eq 0)
      'Profiles without an auth user = 0'                                    = ($orphans -eq 0)
      'Constraints not validated = 0'                                        = ($notValid -eq 0)
      "Policies in public = $ExpectedPolicies"                               = ($policies -eq $ExpectedPolicies)
      'TIKA triggers on auth.users = 2'                                      = ($authTriggers -eq 2)
      'Foreign keys restored (> 0)'                                          = ($fks -gt 0)
    }
    $passed = -not ($checks.Values -contains $false)

    Write-Host ''
    Write-Host '=== RESTORE DRILL RESULT ==='
    $checks.GetEnumerator() | ForEach-Object { Write-Host ("  {0,-4} {1}" -f $(if ($_.Value) { 'OK' } else { 'FAIL' }), $_.Key) }
    Write-Host "  (policies=$policies, auth triggers=$authTriggers, foreign keys=$fks, catalog lines=$($sourceCatalog.Count), roles=$($roles.Count), security definer=$($secdef.Count))"
    if (-not $countsOk) { Compare-Object $source $restored | Format-Table -AutoSize | Out-Host }
    foreach ($d in $catalogDiff) { Write-Host ("    {0} {1}" -f $(if ($d.SideIndicator -eq '<=') { 'source:  ' } else { 'restored:' }), $d.InputObject) }
    foreach ($f in $secdefNotPostgres) { Write-Host "    not owned by postgres: $f" }
    Write-Host "  Log: $log"
  } finally {
    if (Test-Path $pwFile) { Remove-Item $pwFile -Force }
    if (Test-Path (Join-Path $data 'postmaster.pid')) {
      Invoke-TikaPg pg_ctl @('-D', $data, '-m', 'fast', '-w', 'stop') -AllowFailure | Out-Null
    }
    if ($null -eq $previousPassword) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue } else { $env:PGPASSWORD = $previousPassword }
    Remove-Item $drill -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path $drill) { Write-Warning "Could not delete $drill; remove it manually." }
  }
  if (-not $passed) { throw 'RESTORE DRILL FAILED' }
  Write-Host '  RESTORE DRILL PASSED'
}
