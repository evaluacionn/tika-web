# Publicación en producción — TIKA (Supabase + reglas de reserva)

**Alcance:** aplicar la migración `20261201120000_booking_rules_hardening.sql` en el proyecto principal y publicar en GitHub Pages el primer frontend con Supabase (Fases 1–3).
**Estado:** procedimiento preparado. **Nada de esto se ha ejecutado en producción.**
**Proyecto principal:** `mqpvmaebgycmzqbmbzym` · **Web:** `https://evaluacionn.github.io/tika-web/` · **Rama de trabajo:** `feature/supabase`

Cada operación importante tiene antes un **punto de verificación (✔)**. Si alguno no se cumple, **se detiene el proceso** y no se pasa al siguiente paso.

Todos los comandos son de PowerShell y se ejecutan desde la raíz del proyecto (`c:\Trabajo\1.NTW\FORO2_TIKA\TIKA\tika-web`).

---

## 0. Situación de partida (verificada el 2026-12-02)

| Elemento | Estado |
|---|---|
| Web publicada | Rama `gh-pages` en `fa8aec5` (2 de septiembre): la web **anterior a Supabase**, que no usa la base de datos |
| `origin/main` | `554ddce`, anterior a Supabase. No hay workflows de GitHub Actions: hacer push a `main` **no** publica nada |
| `feature/supabase` (local, sin push) | `efcc0da` (integración), `9b6cb96` (Fase 1), `eabeae5` (Fase 2). La Fase 3 está sin commit |
| BD principal | Solo la migración inicial; las huellas de las funciones coinciden con ella (bloque A). 1 groomer activo |
| `tika-test` | Ambas migraciones aplicadas. Pasan la batería SQL (78), la concurrencia, el acceso (`access.test.mjs`) y la compatibilidad cruzada |
| Build de producción | Usa `.env.local`, que apunta a `mqpvmaebgycmzqbmbzym`. En modo producción Vite **no** carga `.env.test.local`. Comprobado: el paquete contiene la referencia del proyecto principal y no la de `tika-test` |

Consecuencia: mientras no se publique el nuevo frontend, aplicar la migración en la BD principal **no afecta a ningún visitante**.

---

## 1. Orden de las operaciones

| # | Operación | Cambia algo fuera del equipo local | Aprobación |
|---|---|---|---|
| 1 | Cierre local: pruebas y 3 commits | No | Commits |
| 2 | Validación final en `tika-test` desde el código con commit | Solo `tika-test` | — |
| 3 | Push de `feature/supabase` (copia de seguridad del trabajo) | GitHub (rama) | Push |
| 4 | Copias de seguridad de la BD principal | No | — |
| 5 | Preflight en la BD principal (solo lectura) | No | — |
| 6 | Migración en la BD principal | **BD principal** | Migración |
| 7 | Postflight y prueba con el build de producción en local | Datos de prueba en la BD principal | — |
| 8 | Merge en `main` y push | GitHub (`main`) | Merge y push |
| 9 | Deploy en GitHub Pages | **Web pública** | Deploy |
| 10 | Pruebas posteriores a la publicación y observación (24–48 h) | Datos de prueba en la BD principal | — |

Si hay que dar marcha atrás, la base de datos y el frontend se pueden revertir **por separado** (sección 11).

---

## 2. Cierre local y commits

### 2.1 ✔ Antes de los commits

```powershell
git switch feature/supabase
git status --short
npm.cmd run test:unit                      # esperado: tests 35, pass 35
node supabase\tests\run-local.mjs          # esperado: All steps passed. Requiere PGlite (supabase/tests/README.md §1)
npm.cmd run build                          # esperado: built in …, sin errores
```

En `git status` solo deben aparecer los archivos de la sección 2.2 y los dos PDF. Ningún `.env*` debe aparecer, porque están ignorados.

Los dos PDF ya están excluidos solo en este equipo (`.git/info/exclude`, hecho el 2026-12-02): siguen en disco pero no aparecen en `git status`. En otro equipo habría que repetirlo:

```powershell
Add-Content .git\info\exclude "docs/TIKA_Analisis_CRUD_Seguridad*.pdf"
```

### 2.2 Commits (rutas explícitas, nunca `git add .`)

**Commit 1 — frontend de la Fase 3 y pruebas unitarias**

```powershell
git add package.json tests/unit src/components src/data src/hooks src/lib src/pages src/utils
git diff --cached --name-status
```

✔ Deben aparecer solo `package.json` (el script `test:unit`), `tests/unit/*.test.mjs` y archivos de `src/`. Después, buscad secretos en lo preparado; no debe salir nada:

```powershell
git diff --cached | Select-String -Pattern 'sb_secret|service_role|eyJhbGci|PASSWORD *=|tika-test\.invalid'
```

```powershell
git commit -m "feat(frontend): booking rules UI with schema compatibility (phase 3)" -m "Counters and limits (4 active bookings, 10 pets) shown from the first booking step, 24 h notice per time slot in Virginia time, reschedule availability per booking, customer price messages separate from the internal reason, staff privacy window with cancelled visits as restricted entries, controlled fallback when the database lacks the migration. Unit tests (npm run test:unit)." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

**Commit 2 — pruebas de API, datos ficticios y ejecutor local**

```powershell
git add supabase/tests/api/_testProject.mjs supabase/tests/api/access.test.mjs supabase/tests/api/frontend-compat.test.mjs supabase/tests/seed/tika-test-fixtures.sql supabase/tests/run-local.mjs supabase/tests/README.md
git diff --cached --name-status
git diff --cached | Select-String -Pattern 'sb_secret|service_role|eyJhbGci|PASSWORD *= *''[^<]'
git commit -m "test: access isolation, cross-version compatibility and tika-test fixtures" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

En el commit 2, la búsqueda solo puede encontrar los marcadores `<contraseña>` del README; nunca un valor real.

**Commit 3 — scripts de publicación y documentación**

```powershell
git add supabase/scripts/preflight_20261201120000.sql supabase/scripts/postflight_20261201120000.sql supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql docs/production-release.md docs/supabase-implementation.md docs/supabase-architecture.md README.md
git diff --cached --name-status
git commit -m "docs: production release procedure, preflight/postflight and project status" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

En el rollback solo cambia el comentario de cabecera; su SQL no varía.

✔ Al terminar:

```powershell
git status --short          # solo los PDF (o nada, si se excluyeron)
git log --oneline -6
```

---

## 3. Validación final en `tika-test`

Se hace sobre el código con commit (el árbol de trabajo debe estar limpio). Con las variables del README de pruebas (§2.5):

```powershell
npm.cmd run test:unit
node supabase\tests\api\access.test.mjs          # All access checks passed.
node supabase\tests\api\frontend-compat.test.mjs # All compatibility checks passed.
```

En el SQL Editor de **`tika-test`**:

1. Ejecuta `supabase/scripts/postflight_20261201120000.sql`. Todas las filas deben tener `ok = true`; así se valida el script en un Supabase real.
2. Ejecuta `supabase/scripts/preflight_20261201120000.sql`. Como `tika-test` ya está migrado, **P01–P06 deben salir `false`**: eso demuestra que el preflight bloquea una segunda aplicación.
3. Vuelve a ejecutar `supabase/tests/seed/tika-test-fixtures.sql`.

Prueba manual breve con `npm.cmd run dev -- --mode test`: las pruebas pendientes de la sección 12.1.

Al terminar: `Remove-Item Env:TIKA_TEST_*`.

---

## 4. Push de la rama de trabajo (copia de seguridad)

✔ `git status --short` limpio y los tres commits presentes.

```powershell
git push -u origin feature/supabase
```

Esto no publica nada ni modifica `main`.

---

## 5. Copias de seguridad de la BD principal

**Hacedlas el mismo día de la migración, justo antes.**

### 5.0 Herramientas (este equipo no las tiene instaladas: comprobado el 2026-12-02)

`pg_dump`, `pg_restore` y `psql` no están instalados y Docker tampoco. Hay que instalar PostgreSQL 17 desde el instalador oficial (EDB), que incluye las herramientas de línea de comandos y un servidor **local** para el simulacro de restauración (sección 5.4):

```powershell
winget search PostgreSQL.PostgreSQL          # ✔ debe aparecer PostgreSQL.PostgreSQL.17
winget install --id PostgreSQL.PostgreSQL.17 -e --interactive
```

En el instalador:
- marcad **PostgreSQL Server** y **Command Line Tools**; pgAdmin y Stack Builder son opcionales;
- puerto 5432;
- la contraseña de `postgres` es **solo local**, distinta de la de Supabase.

Si `winget` no encuentra el paquete, usad el instalador de *EDB → PostgreSQL 17 → Windows x86-64*.

```powershell
$env:Path += ';C:\Program Files\PostgreSQL\17\bin'     # solo para esta sesión
pg_dump --version; pg_restore --version; psql --version     # ✔ 17.x en los tres
```

La versión 17 sirve aunque el servidor de Supabase sea la 15: `pg_dump` debe ser de una versión **igual o superior** a la del servidor (P17 del preflight).

### 5.0.1 Qué se respalda y por qué

| Copia | Contenido | Por qué |
|---|---|---|
| A. `tika-app.dump` | Esquemas `public` y `private`: tablas, datos, funciones, triggers, políticas y permisos | Toda la aplicación |
| B. `tika-auth.dump` | `auth.users` y `auth.identities`, estructura y datos | `profiles.id` referencia a `auth.users`. Sin estas filas no se pueden restaurar los perfiles ni iniciar sesión con las cuentas. **Contiene hashes de contraseñas:** se guarda como dato sensible |
| C. Configuración (no está en la BD) | Capturas de *Authentication → URL Configuration*, *Sign In / Providers*, *Emails/SMTP*, *Rate limits* y *Project Settings → API* (esquemas expuestos) | Se restaura a mano |
| No se respalda | Sesiones y tokens (los usuarios vuelven a iniciar sesión), registros internos de Supabase y Storage (la app no lo usa; comprobad en *Storage* que no hay buckets) | Supabase los recrea o no aplican |

**Escenarios de recuperación**

| Escenario | Cómo se recupera |
|---|---|
| R1. Deshacer la migración | Script de rollback (sección 11.4). No usa las copias |
| R2. Filas o tablas dañadas en el mismo proyecto | Se restauran A y B en el servidor local (sección 5.4), se exportan las filas afectadas a CSV y se reimportan en el SQL Editor |
| R3. Pérdida total del proyecto | Proyecto nuevo con las migraciones del repositorio, datos de B y luego datos de A en orden de dependencias. El orden exacto se valida en el simulacro de la sección 5.4 |

En Supabase, el rol `postgres` no es superusuario, así que `pg_restore --disable-triggers` no sirve allí. Por eso el orden de restauración debe probarse antes y no improvisarse.

### 5.1 Copias de Supabase

**Dashboard → (proyecto principal) → Database → Backups.** Anotad qué ofrece vuestro plan. En el plan gratuito, normalmente no hay copias restaurables desde el panel; comprobadlo en vuestro proyecto. Si no las hay, la copia de seguridad es la de la sección 5.2. **Los CSV de la sección 5.3 no sustituyen a una copia restaurable.**

### 5.2 Volcado lógico restaurable (`pg_dump`)

Necesitáis el cliente de PostgreSQL (`pg_dump`, `pg_restore`) de una versión **igual o superior** a la del servidor. La versión del servidor aparece en P17 del preflight. La cadena de conexión está en **Dashboard → Connect → Session pooler**.

```powershell
$backupDir = "$HOME\tika-backups\$(Get-Date -Format yyyyMMdd-HHmm)-pre-m2"
New-Item -ItemType Directory -Force $backupDir | Out-Null
$sec = Read-Host 'Database password (main project)' -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$db = 'postgresql://postgres.mqpvmaebgycmzqbmbzym@<host-del-session-pooler>:5432/postgres'

# A) Esquemas de la aplicación, estructura y datos
pg_dump --dbname $db --schema=public --schema=private --format=custom --file "$backupDir\tika-app.dump"

# B) Cuentas (contienen hashes de contraseñas: guardar como dato sensible)
pg_dump --dbname $db --data-only --table=auth.users --table=auth.identities --format=custom --file "$backupDir\tika-auth.dump"

Remove-Item Env:PGPASSWORD
```

✔ Comprobación de los volcados:

```powershell
pg_restore --list "$backupDir\tika-app.dump"  | Select-String 'TABLE DATA'   # profiles, pets, services, bookings, booking_* …
pg_restore --list "$backupDir\tika-auth.dump" | Select-String 'TABLE DATA'   # users, identities
Get-ChildItem $backupDir                                                     # tamaño mayor que 0
```

Las copias quedan **fuera del repositorio** y nunca se suben a GitHub ni a `tika-test`.

### 5.3 Exportaciones CSV (complemento)

En **Table Editor**, para cada tabla: **Export → CSV** de `profiles`, `pets`, `services`, `bookings`, `booking_status_history`, `booking_price_adjustments` y `booking_staff_notes`. Guardadlas en la misma carpeta.

### 5.4 Simulacro de restauración (obligatorio antes de migrar)

Listar el contenido del archivo no basta: hay que demostrar que se puede restaurar. Se hace en dos tandas, en el servidor **local** de la sección 5.0:

1. **Primero con `tika-test`** (sin datos personales): volcados A y B de `tika-test` → restauración en una base local nueva → los recuentos coinciden con los de su preflight o postflight. Así se valida el procedimiento completo.
2. **Después con el proyecto principal**, con los volcados reales del día → mismos pasos → los recuentos coinciden con P16.

Los comandos exactos del simulacro (creación de los roles de Supabase en local, orden de restauración y consultas de verificación) se preparan y prueban en ese paso. Ningún volcado se restaura nunca en Supabase durante el simulacro.

---

## 6. Preflight en la BD principal (solo lectura)

✔ En la barra superior del Dashboard aparece el **proyecto principal**, y la URL contiene `mqpvmaebgycmzqbmbzym`.

**SQL Editor → New query** → pega `supabase/scripts/preflight_20261201120000.sql` → **Run**. Guarda el resultado con **Export → CSV** en la carpeta de la copia.

| Comprobación | Si no está `ok` | Por qué |
|---|---|---|
| P01–P08 (esquema y datos) | **Detener.** P04 indica qué función difiere | La migración abortaría, o el proyecto no es el esperado |
| P09 visitas en curso > 0 | **Detener** hasta que no quede ninguna (completarlas o cancelarlas) | La web publicada no usa la BD, así que solo pueden ser datos de pruebas antiguas. Una visita a medias bloquearía la retirada del groomer y dejaría estados incoherentes |
| P10 groomers activos = 0 | **Detener** | Con capacidad 0, la migración rechaza toda reserva nueva ("We are not accepting bookings right now") y las pruebas posteriores fallarían |
| P11 franjas por encima de la capacidad > 0 | **Detener** y resolver (cancelar las reservas de prueba sobrantes o activar otro groomer) | Esas reservas no se podrían reprogramar dentro de la capacidad y el groomer quedaría bloqueado. Además indica datos incoherentes |
| P14 cuentas inactivas con reservas futuras > 0 | **Detener** y decidir caso por caso (sección 6.1) | La migración solo cancela las reservas al desactivar una cuenta **a partir de ahora**, no las anteriores. Quedarían reservas asignables de clientes sin acceso |
| P12, P13 límites ya superados | Continuar y anotar | Se conservan. Esas cuentas no podrán crear más reservas o mascotas hasta bajar del límite |
| P15, P16, P17 | Continuar | Informativas (P16 se compara con Q12 del postflight) |

### 6.1 Si P09, P11 o P14 no son 0 (solo lectura)

```sql
select b.booking_code, b.status, p.email, p.is_active,
       to_char(b.scheduled_start at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') as virginia_start,
       b.assigned_staff_id is not null as assigned
from public.bookings b join public.profiles p on p.id = b.customer_id
where b.status in ('on_the_way', 'in_progress')
   or (b.status in ('pending', 'confirmed') and b.scheduled_end > now() and not p.is_active)
order by b.scheduled_start;
```

Enviad el resultado (códigos y estados; los correos pueden ir enmascarados) y prepararé la corrección concreta antes de seguir.

Anotad P16 (recuento de filas) para compararlo con Q12 del postflight.

---

## 7. Migración en la BD principal

✔ Preflight sin bloqueos, copias verificadas, el mismo día, sin visitas en curso y en una franja de poco uso.

**SQL Editor → New query** → pega el contenido completo de `supabase/migrations/20261201120000_booking_rules_hardening.sql` → **Run**.

| Resultado | Significado |
|---|---|
| *Success. No rows returned* | Aplicada |
| `TIKA migration aborted: these remote objects differ…` | No ha cambiado nada (es una única transacción). Detenerse |
| `TIKA migration 20261201120000 is already applied` | Ya estaba aplicada. Ejecutar el postflight |
| Cualquier otro error | No ha cambiado nada. Copiad el mensaje y detened el proceso |

---

## 8. Postflight y prueba previa a publicar

1. **SQL Editor** → `supabase/scripts/postflight_20261201120000.sql` → **Run**.
   - ✔ Todas las filas tienen `ok = true`.
   - ✔ Q12 coincide con P16, salvo que alguien haya usado la web entre medias, cosa improbable porque la web publicada no usa la BD.
2. Prueba con el build de producción en local, con la BD principal y todavía sin publicar:

   ```powershell
   Get-ChildItem Env:VITE_* -ErrorAction SilentlyContinue   # ✔ no debe mostrar nada
   npm.cmd run build
   npm.cmd run preview                                       # http://localhost:4173/tika-web/
   ```

   Usad las cuentas del equipo en producción: admin, el groomer activo y la cuenta de cliente de prueba de Mateo Llano. Recorred la lista de la sección 11.1: el resultado debe ser el mismo que en `tika-test`.

3. **Reactivar *VIP Treatment*** (se desactivó durante pruebas anteriores). Comprobación previa, de solo lectura:

   ```sql
   select slug, name, is_active, price, duration_minutes, duration_label, duration_short, sort_order
   from public.services order by sort_order;
   ```

   ✔ Esperado: `vip-treatment` con `is_active = false`, precio 130.00, 150 minutos, `2.5h` y orden 3, sin otros cambios.

   - Reactivadlo **desde la aplicación**, en el build local contra producción: admin → **Admin → Services** → fila *VIP Treatment* (etiqueta *Inactive*) → botón **Activate**. Mensaje esperado: «VIP Treatment is now active.» Así el cambio pasa por los permisos de administrador (RLS) y no por SQL directo.
   - ✔ La consulta anterior muestra `is_active = true`.
   - ✔ Al cerrar sesión, la página *Services* muestra los 3 servicios.

---

## 9. Merge en `main` y push

✔ La migración está aplicada y verificada, y la prueba de la sección 8 ha ido bien.

```powershell
git fetch origin
git switch main
git status -sb                         # ✔ main…origin/main sin "ahead/behind" (554ddce)
git merge --ff-only feature/supabase   # ✔ "Fast-forward"; si no puede ser fast-forward, detenerse
git log --oneline -5
git push origin main
```

`main` no publica nada por sí mismo, porque GitHub Pages sirve la rama `gh-pages`.

---

## 10. Deploy en GitHub Pages

### 10.1 Configuración y build verificado

✔ **Configuración de Auth del proyecto principal** (revisión manual en el panel; anotad el valor real de cada punto):

| Punto | Dónde | Valor esperado | Si no coincide |
|---|---|---|---|
| Site URL | Authentication → URL Configuration | `https://evaluacionn.github.io/tika-web/` | Corregir antes del deploy (los enlaces de correo fallarían) |
| Redirect URLs | Ídem | `https://evaluacionn.github.io/tika-web/` y `http://localhost:5173/tika-web/` | Corregir |
| Confirm email | Authentication → Sign In / Providers → Email | Activado | Decisión del equipo; recomendado activado |
| Longitud mínima de contraseña | Ídem | ≥ 8 (la app exige 8) | Si es mayor, la app muestra el mensaje de Supabase |
| Secure email change | Ídem | Activado | Recomendado |
| Anonymous sign-ins | Authentication → Sign In / Providers | Desactivado | **Desactivar** |
| Protección contra contraseñas filtradas (S9) | Authentication → Attack Protection | Activado si el plan lo permite | Anotar como riesgo pendiente si no está disponible |
| CAPTCHA (S9) | Authentication → Attack Protection | **Desactivado** | La app no envía token de CAPTCHA: activarlo **rompería el registro y el inicio de sesión**. Requiere una fase futura |
| MFA (S9) | Authentication → Multi-Factor | Sin obligatoriedad | La app no implementa MFA: no imponerlo |
| Rate limits | Authentication → Rate Limits | Valores por defecto | Revisar el límite de correos (SMTP integrado) |
| Caducidad del JWT (S2) | Project Settings → JWT Keys (o Authentication → Sessions) | 3600 s o menos | Una cuenta desactivada conserva su sesión hasta que caduca, pero RLS le niega todos los datos. Aceptado |
| IDs internos visibles (S3) | — | Sin configuración | Aceptado: un UUID no da acceso sin RLS. Se revisará en una fase futura |
| Esquemas expuestos | Project Settings → API | `public`, `graphql_public` (no `private`) | **Detener** si `private` está expuesto |

```powershell
git switch main
git status --short                                        # ✔ limpio (salvo los PDF)
Get-ChildItem Env:VITE_* -ErrorAction SilentlyContinue    # ✔ nada
Select-String -Path .env.local -Pattern '^VITE_SUPABASE_URL=https://mqpvmaebgycmzqbmbzym\.supabase\.co\s*$'   # ✔ 1 coincidencia
Select-String -Path .env.local -Pattern 'sb_secret|service_role'                                            # ✔ nada

if (Test-Path dist) { Remove-Item -Recurse -Force dist }
npm.cmd run build

# ✔ el paquete apunta al proyecto principal y no a tika-test
(Select-String -Path dist\assets\*.js -SimpleMatch 'mqpvmaebgycmzqbmbzym' -List).Count       # ✔ 1
$testRef = ([regex]'https://([a-z0-9]+)\.supabase\.co').Match((Get-Content .env.test.local -Raw)).Groups[1].Value
(Select-String -Path dist\assets\*.js -SimpleMatch $testRef -List).Count                     # ✔ 0
(Select-String -Path dist\assets\*.js -Pattern 'sb_secret_[A-Za-z0-9]|service_role"' -List).Count   # ✔ 0

# Copia del artefacto publicado, para volver a él si hiciera falta
Compress-Archive -Path dist\* -DestinationPath "$HOME\tika-backups\dist-$(git rev-parse --short HEAD).zip"
```

### 10.2 Publicación

Se publica **exactamente** el `dist` verificado. `npm run deploy` volvería a compilar antes de publicar, así que se usa `gh-pages` directamente:

```powershell
npx gh-pages -d dist -m "Deploy main $(git rev-parse --short HEAD): Supabase + booking rules"
```

✔ Tras 1–10 minutos, el sitio sirve el mismo paquete que hay en `dist`:

```powershell
$live = (Invoke-WebRequest https://evaluacionn.github.io/tika-web/ -UseBasicParsing).Content
[regex]::Match($live, 'assets/index-[^"]+\.js').Value
(Get-ChildItem dist\assets\index-*.js).Name                # ✔ el mismo nombre
```

---

## 11. Pruebas posteriores, observación y rollback

### 11.1 Pruebas en producción (navegador privado, y también a 375 px)

Usad cuentas del equipo. Las reservas de prueba llevan en la dirección `TEST release` y se cancelan al terminar.

1. **Público:** Home, Services (3 servicios con precio y duración desde la BD), FAQ. Recargar `#/services`. Sin errores en la consola.
2. **Cliente de prueba:**
   - *My Bookings* muestra "N of 4 active bookings" y *My Pets* "N of 10 pets".
   - Reserva: la fecha mínima es la de dentro de 24 h y las horas anteriores aparecen tachadas.
   - Confirmar una reserva para dentro de 3 días o más; aparece la confirmación.
   - Abrir el detalle: duración sin cortes y el historial.
3. **Admin**, sobre esa reserva:
   - asignar al groomer;
   - ajustar el precio con un mensaje para el cliente;
   - comprobar que el cliente ve el mensaje y no el motivo interno.
4. **Groomer:**
   - ve la reserva en *Upcoming*;
   - *Start Trip* está desactivado y muestra la hora a partir de la cual se activa.
   - Después, el admin cancela la reserva, y el groomer la ve en *All* y con el filtro *Cancelled* como entrada restringida, sin datos personales.
5. **Correo:** registro con un alias del equipo → correo de confirmación → el enlace vuelve a `https://evaluacionn.github.io/tika-web/`. Repetir con *Forgot password*.
   - Ojo: el SMTP integrado de Supabase tiene un límite muy bajo de envíos.
6. **Admin → Users:** solo lectura. **No** desactivar al único groomer activo.
7. **DevTools → Network:** `rpc/list_my_cancelled_assignments` responde 200 y no hay respuestas 4xx/5xx inesperadas.

Observación de 24–48 h en **Logs → API / Postgres** del proyecto principal.

### 11.2 Cuándo revertir

| Situación | Acción |
|---|---|
| Datos visibles para quien no debe verlos | Rollback del frontend **inmediato**; investigar RLS |
| Errores 5xx o `PGRST` sostenidos, o reservas legítimas rechazadas por una regla mal aplicada | Rollback de la capa afectada |
| Fallos de UX o de textos sin riesgo | Corregir y publicar de nuevo, sin rollback |

### 11.3 Rollback del frontend (no toca la BD)

Vuelve a publicar la web anterior a Supabase, el commit `fa8aec5` de `gh-pages`. No reescribe el historial: crea un commit nuevo encima.

```powershell
git fetch origin gh-pages
git worktree add ..\tika-pages-rollback fa8aec5
npx gh-pages -d ..\tika-pages-rollback -m "Rollback: restore pre-Supabase site (fa8aec5)"
git worktree remove ..\tika-pages-rollback
```

✔ El sitio vuelve a servir `assets/index-CXZMpOPc.js` (comprobación de la sección 10.2).

Para volver a un build de Supabase anterior, descomprimid su `dist-<sha>.zip` en una carpeta y publicadla con el mismo comando.

### 11.4 Rollback de la BD (el frontend puede quedarse publicado)

El frontend de la Fase 3 funciona sin la migración; está verificado en `tika-test`. Solo se pierden los mensajes de precio para el cliente y las reglas nuevas.

1. Exportad lo que se pierde (SQL Editor, guardar como CSV):

   ```sql
   select id, booking_id, customer_note from public.booking_price_adjustments where customer_note is not null;
   select id, customer_id, scheduled_start from public.bookings where cancellation_reason = 'Account deactivated';
   ```

2. Ejecutad `supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql`. Es una única transacción.
3. ✔ El preflight vuelve a pasar sin bloqueos, con 17 políticas.
4. Las reservas canceladas por desactivación **no** se restauran automáticamente. Se decide caso por caso.

**Restaurar el volcado de la sección 5.2** es el último recurso, solo si hay datos corruptos. Sustituye datos actuales y debe planificarse aparte: nunca sobre la BD en uso sin una copia nueva previa.

---

## 12. Comprobaciones manuales pendientes y riesgos residuales

### 12.1 Pendientes antes de publicar (en `tika-test`, salvo indicación)

Resultados informados por el equipo el 2026-12-02:

- [x] Pruebas unitarias (35/35), de acceso (`All access checks passed`) y de compatibilidad (`All compatibility checks passed`).
- [x] Límite de reservas activas: se puede crear la cuarta y no la quinta. El aviso aparece en *My Bookings* y en el flujo, no se puede saltar accediendo directamente a un paso posterior, y el flujo vuelve a estar disponible al cancelar una reserva.
- [x] Duraciones e historial de ajustes de precio correctos en móvil.
- [x] El admin ve las canceladas con sus datos completos y su historial. La reasignación de una cancelada está deshabilitada.
- [x] Separación de información entre admin, groomer y cliente.
- [x] T3 *Admin → Users*: se rechaza la desactivación del último groomer activo cuando dejaría reservas sin capacidad suficiente. El error se muestra y el usuario sigue activo.
- [x] T4: el mensaje de 4 caracteres se rechaza y el precio y el historial quedan intactos.
- [x] T5: con la décima mascota, el contador pasa a «10 of 10», aparece el aviso y *Add Pet* se desactiva. Al borrarla, vuelve a «9 of 10» y el botón se activa.
- [x] T6: navegación con teclado en *My Pets* y en las tarjetas restringidas del Staff Portal (seleccionar y abrir).
- [x] Pruebas SQL, de concurrencia y del ciclo de rollback en `tika-test`.

**Todas las comprobaciones obligatorias en `tika-test` están superadas** (2026-12-02).
- [ ] Opcional, no realizada: interfaz en modo `legacy` (tras el rollback en `tika-test`): sin contadores ni mensajes nuevos, y el ajuste de precio con mensaje falla de forma explícita. Las pruebas de API ya lo cubren.
- [ ] En producción: flujos de correo (registro y recuperación de contraseña), en la sección 11.1.

### 12.1.1 Limitaciones de las pruebas

Lo que las pruebas **no** demuestran, para tenerlo presente al publicar:

| Limitación | Consecuencia y mitigación |
|---|---|
| `tika-test` usa datos ficticios y muy poco volumen | El comportamiento con los datos reales de producción se comprueba con el preflight y las pruebas de la sección 11.1 |
| No hay pruebas automáticas de la interfaz en navegador (E2E) | La interfaz se verificó a mano. Las reglas están cubiertas por pruebas unitarias, SQL y de API |
| Teclado: revisado en *My Pets* y en el Staff Portal; responsive, en las pantallas de la guía | No se ha hecho una auditoría completa con lector de pantalla |
| El modo `legacy` de la interfaz solo se probó por API | La degradación está cubierta por `frontend-compat.test.mjs` en ambas versiones de la BD |
| La concurrencia se probó con pocas sesiones simultáneas | Los bloqueos están verificados; no se ha hecho una prueba de carga. El volumen actual es muy bajo |
| El SQL de PGlite no es idéntico al de Supabase (roles y Auth simulados) | Por eso todo se repitió en `tika-test`, que es un Supabase real |
| Correo de Auth (registro, recuperación de contraseña) y URLs de producción | Solo se pueden probar tras publicar (sección 11.1) |
| La restauración de copias aún no se ha ensayado | Es obligatorio hacer el simulacro (sección 5.4) antes de migrar |
| El deploy en GitHub Pages y su rollback no se han ensayado | Los comandos están verificados en local. El rollback no reescribe el historial |

### 12.2 Riesgos residuales

| Riesgo | Nivel | Mitigación actual |
|---|---|---|
| El plan puede no tener copias restaurables | Medio | `pg_dump` propio antes de migrar (sección 5.2) |
| Solo 1 groomer activo: no se puede retirar mientras tenga reservas futuras | Operativo | Regla aprobada; el error se explica en *Admin → Users* |
| SMTP integrado con un límite muy bajo | Medio | SMTP propio antes de abrir a clientes reales |
| Una cuenta desactivada conserva su sesión de Auth hasta que caduca (S2) | Bajo | RLS (`active_uid`) le niega todos los datos |
| IDs internos (UUID) visibles para el cliente (S3) | Bajo | No dan acceso: RLS |
| Configuración de Auth de producción (S9: contraseñas filtradas, CAPTCHA, MFA para admin) | Medio | Pendiente de revisar en el panel |
| El staff con acceso vigente puede leer la fila completa del perfil del cliente, incluidos email y rol | Bajo | Acceso limitado a su ventana; minimización pendiente |
| La detección del esquema se guarda por sesión | Bajo | Cada llamada tiene su propia alternativa; basta con recargar |
| Paquete principal de 501 kB (aviso de Vite) | Bajo | Solo rendimiento |
| Sin CI: las pruebas se ejecutan a mano | Medio | Lista de comprobación de este documento |
| `statement_timeout` de 8 s con mucha concurrencia | Bajo | Volumen actual muy bajo |

### 12.3 Mejoras para futuras versiones

1. Vista o RPC del perfil para el staff solo con nombre y teléfono (minimización).
2. SMTP propio, revisión de Auth (contraseñas filtradas, CAPTCHA en el registro, MFA para administradores).
3. GitHub Actions con `npm run test:unit`, `run-local.mjs` y el build en cada PR. Despliegue desde CI en lugar de desde un equipo local.
4. Dividir el paquete (`manualChunks`) para bajar de 500 kB.
5. Cierre automático de reservas `pending` vencidas (`pg_cron`) y paginación del panel (más de 200 citas).
6. Horarios individuales de los groomers y funciones comerciales, aplazadas por decisión del equipo.
7. CSP por `<meta>` para reducir el riesgo de XSS con la sesión en `localStorage`.
8. Plan con copias diarias o PITR cuando haya clientes reales.
