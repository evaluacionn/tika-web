# Pruebas de las migraciones de TIKA

Pruebas repetibles de la migración `20261201120000_booking_rules_hardening.sql` (y de la inicial) y del frontend que la usa (Fase 3):

| Nivel | Archivo | Dónde se ejecuta | Qué demuestra |
|---|---|---|---|
| 0. Unitarias del frontend | [`../../tests/unit/`](../../tests/unit/) (`npm run test:unit`) | Tu equipo, sin conexión | Reglas en hora de Virginia (24 h, DST), contadores con la misma definición que la BD, validaciones, mensajes de error y que la degradación solo actúa ante funciones o columnas inexistentes. Fallan si las constantes del frontend y de la migración se separan |
| 1. Local, sin conexión | [`run-local.mjs`](run-local.mjs) | Tu equipo (PostgreSQL 17 en WebAssembly, PGlite) | Backfill sin efectos secundarios, precondiciones, la batería completa, que el rollback deja el esquema idéntico al inicial, las salvaguardas y el resultado del script de datos ficticios, y que el acceso del staff a un cliente se mantiene con otra reserva válida y se pierde con la última |
| 2. Batería SQL | [`20261201120000_booking_rules_hardening.test.sql`](20261201120000_booking_rules_hardening.test.sql) | Nivel 1 y **SQL Editor del proyecto de pruebas** | 78 comprobaciones de reglas, RLS, permisos y bloqueos con usuarios simulados. Nunca deja datos |
| 3. Concurrencia por API | [`api/concurrency.test.mjs`](api/concurrency.test.mjs) | Tu equipo contra el **proyecto de pruebas** | Último horario, límites de reservas y mascotas, desactivación de clientes y retirada de groomers con peticiones simultáneas reales |
| 4. Acceso y aislamiento por API | [`api/access.test.mjs`](api/access.test.mjs) | Tu equipo contra el **proyecto de pruebas** | Visitante anónimo, cliente frente a cliente, groomer asignado y no asignado, ventana de privacidad del staff (pérdida y mantenimiento del acceso), cuentas desactivadas y llamadas directas a las RPC. Correcta con o sin los datos ficticios |
| 5. Compatibilidad cruzada | [`api/frontend-compat.test.mjs`](api/frontend-compat.test.mjs) | Tu equipo contra el **proyecto de pruebas**, con y sin la migración | El código real del frontend anterior (Fase 1) y del actual contra la BD nueva y la anterior |
| Datos ficticios | [`seed/tika-test-fixtures.sql`](seed/tika-test-fixtures.sql) | **SQL Editor del proyecto de pruebas** | Reservas en todos los estados para revisar la interfaz (apartado 4) |

> **Nunca ejecutes los niveles 2 a 5 ni los datos ficticios en el proyecto principal.** La batería SQL deshace todo al terminar, pero bloquea tablas durante unos segundos y crea usuarios temporales. Los niveles 3 a 5 crean y cancelan reservas reales. El script de datos ficticios se niega a ejecutarse si existe cualquier cuenta fuera de `@tika-test.invalid`.

---

## 1. Pruebas locales (sin Supabase, sin Docker)

```bash
npm install --no-save @electric-sql/pglite@0.3.7   # no modifica package.json ni package-lock.json
node supabase/tests/run-local.mjs
```

Resultado esperado:

```
  PASS  1. Backfill of duration_minutes has no side effects
  PASS  2a. Migration aborts if a replaced function differs (no partial changes)
  PASS  2b. Migration refuses to run twice
        TIKA_TESTS_PASSED (78 checks). ...
  PASS  3. Test suite on the migrated schema
  PASS  4. Rollback restores the initial schema; migration re-applies cleanly
```

`supabase/tests/local/supabase_stub.sql` imita solo lo imprescindible de Supabase (roles `anon` y `authenticated`, `auth.users` y `auth.uid()`). Por eso el nivel 1 **no sustituye** a los niveles 2 y 3 en un proyecto real.

---

### 1.1 Herramientas de respaldo (PowerShell, sin Supabase)

`backup-drill-harness.ps1` prueba `supabase/scripts/backup/tika-backup-tools.ps1` con un servidor PostgreSQL 17 temporal (`127.0.0.1:54330`, contraseña aleatoria). Necesita los binarios en `C:\Program Files\PostgreSQL\17\bin`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File supabase\tests\local\backup-drill-harness.ps1
```

Comprueba: simulacro correcto con propietarios y privilegios; ausencia de falsos positivos (políticas esperadas incorrectas, privilegio que falta en la restauración); limpieza si el servidor no arranca; volcado alterado; `Compare-TikaLive` con datos y permisos cambiados; respaldo rechazado si hay escrituras y coherencia de la instantánea aunque las haya; protección del proyecto principal; carpeta privada. Termina con `exit 1` si algo falla o quedan carpetas temporales.

## 2. Proyecto de Supabase aislado para pruebas

Un segundo proyecto, totalmente independiente del principal: otra base de datos, otras claves y otros usuarios. Nada de lo que ocurra en él afecta al proyecto principal.

### 2.1 Crear el proyecto

1. **Dashboard → New project**, en la misma organización.
   - Nombre: `tika-test`. Región: la misma del principal.
   - *Database password*: una nueva, guardada en tu gestor de contraseñas. No la reutilices ni la guardes en el repositorio.
   - El plan gratuito permite dos proyectos activos por organización. Puedes pausarlo cuando no lo uses.
2. **No** conectes la integración de GitHub ni *Branching* en este proyecto.
3. **Authentication → Sign In / Providers → Email**: puedes desactivar *Confirm email* (solo en este proyecto) para no depender del correo.
4. **Authentication → URL Configuration**: Site URL `http://localhost:5173/tika-web/`. Solo si vas a probar la interfaz contra este proyecto (apartado 2.5).
5. **Project Settings → API**: comprueba que *Exposed schemas* sea `public` (y `graphql_public`), igual que en el principal.

### 2.2 Aplicar las migraciones (SQL Editor del proyecto `tika-test`)

Antes de cada paso, comprueba en la barra superior que estás en **`tika-test`**.

1. **New query** → pega el contenido completo de `supabase/migrations/20261125000000_initial_schema.sql` → **Run**. Esperado: *Success. No rows returned*.
2. **New query** → pega `supabase/migrations/20261201120000_booking_rules_hardening.sql` → **Run**.
   - Esperado: *Success*.
   - Si aparece `TIKA migration aborted: these remote objects differ…`, la transacción se ha deshecho entera y no se ha cambiado nada.

### 2.3 Ejecutar la batería SQL

1. **New query** → pega `supabase/tests/20261201120000_booking_rules_hardening.test.sql` → **Run**.
2. Resultado esperado: **un error** con el texto `TIKA_TESTS_PASSED (78 checks)…`. Es intencionado: el error deshace todos los cambios de la prueba.
3. Si aparece `TIKA_TEST_FAILED [<id>] …`, anota el identificador y el mensaje.
4. Para probar el rollback:
   - ejecuta `supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql`;
   - vuelve a aplicar la migración (paso 2 del apartado 2.2);
   - repite la batería.

### 2.4 Cuentas para la prueba de concurrencia

1. **Authentication → Users → Add user → Create new user**, marcando *Auto Confirm User*. Crea cinco cuentas: admin, groomer 1, groomer 2, cliente A y cliente B.
   - Usa direcciones del dominio reservado `.invalid`, que no recibe correo. Con *Auto Confirm User* no se envía ningún correo, así que no hace falta ningún dato personal.
   - El script de datos ficticios espera exactamente `admin@tika-test.invalid`, `groomer1@tika-test.invalid`, `groomer2@tika-test.invalid`, `customer-a@tika-test.invalid` y `customer-b@tika-test.invalid`. Si tus cuentas usan otras direcciones del mismo dominio, cámbialas solo en el apartado 0 de ese script.
   - Las contraseñas deben ser nuevas y exclusivas de `tika-test`.
2. **SQL Editor** (en `tika-test`), sustituyendo los cinco correos:

   ```sql
   update public.profiles set role = 'admin', full_name = 'Test Admin' where email = '<admin>';
   update public.profiles set role = 'staff', full_name = 'Test Groomer 1' where email = '<groomer 1>';
   update public.profiles set role = 'staff', full_name = 'Test Groomer 2', is_active = false where email = '<groomer 2>';
   update public.profiles set full_name = 'Customer A', phone = '(555) 010-0001' where email = '<cliente A>';
   update public.profiles set full_name = 'Customer B', phone = '(555) 010-0002' where email = '<cliente B>';
   insert into public.pets (owner_id, name, size)
   select id, 'Test Pet', 'small' from public.profiles where email in ('<cliente A>', '<cliente B>');

   -- Comprobación: 1 admin, 1 staff activo, 1 staff inactivo, 2 clientes con teléfono
   select email, role, is_active, phone from public.profiles order by role, email;
   ```

3. Debe haber **exactamente un groomer activo** (groomer 1), con el groomer 2 **inactivo**:
   - La capacidad de partida es 1, así que la prueba del "último horario" es determinista.
   - Los escenarios 5 y 6 activan y retiran groomers por su cuenta y los dejan como estaban.

### 2.5 Ejecutar la prueba de concurrencia

1. Copia la URL y la clave **publishable** de **Project Settings → API Keys** de `tika-test`. **Nunca** uses la clave `secret` ni la `service_role`.
2. Define las variables solo en la sesión de la terminal (PowerShell):

   ```powershell
   $env:TIKA_TEST_SUPABASE_URL = 'https://<ref-de-tika-test>.supabase.co'
   $env:TIKA_TEST_SUPABASE_PUBLISHABLE_KEY = '<publishable key de tika-test>'
   $env:TIKA_TEST_CONFIRM = 'isolated-test-project'
   $env:TIKA_TEST_ADMIN_EMAIL = '<admin>';        $env:TIKA_TEST_ADMIN_PASSWORD = '<contraseña>'
   $env:TIKA_TEST_CUSTOMER_A_EMAIL = '<cliente A>'; $env:TIKA_TEST_CUSTOMER_A_PASSWORD = '<contraseña>'
   $env:TIKA_TEST_CUSTOMER_B_EMAIL = '<cliente B>'; $env:TIKA_TEST_CUSTOMER_B_PASSWORD = '<contraseña>'
   $env:TIKA_TEST_SECOND_GROOMER_EMAIL = '<groomer 2>'
   node supabase/tests/api/concurrency.test.mjs
   ```

   Los niveles 4 y 5 necesitan además iniciar sesión como los groomers:

   ```powershell
   $env:TIKA_TEST_GROOMER_EMAIL = '<groomer 1>';  $env:TIKA_TEST_GROOMER_PASSWORD = '<contraseña>'
   $env:TIKA_TEST_SECOND_GROOMER_PASSWORD = '<contraseña del groomer 2>'
   ```

3. El script se niega a ejecutarse en estos casos:
   - falta `TIKA_TEST_CONFIRM`;
   - la URL coincide con la de `.env.local` (el proyecto principal).
4. Nunca imprime claves, contraseñas ni tokens.
5. Al terminar cancela las reservas y borra las mascotas que creó. Las reservas canceladas permanecen, porque la API no permite borrar reservas; es lo esperado en un proyecto de pruebas.

### 2.6 (Opcional) Probar la interfaz contra `tika-test`

Vite carga `.env.test.local` con `--mode test`. Ese archivo está ignorado por `.gitignore` (patrón `.env.*`), así que `.env.local` no se toca:

```bash
# .env.test.local  (solo URL y clave publishable de tika-test)
npm run dev -- --mode test
```

### 2.7 Al terminar

Pausa el proyecto (**Project Settings → General → Pause project**) o elimínalo. Borra las variables de la terminal o cierra la sesión.

---

## 3. Pruebas unitarias del frontend

```bash
npm run test:unit
```

No necesitan conexión ni dependencias nuevas (`node --test`, Node 20 o posterior).

---

## 4. Datos ficticios para revisar la interfaz (`tika-test`)

1. Comprueba en la barra superior que estás en **`tika-test`**.
2. Si el cliente A tiene reservas activas creadas a mano, cancélalas. El script lo comprueba y se detiene si las encuentra.
3. **SQL Editor → New query** → pega `supabase/tests/seed/tika-test-fixtures.sql` → **Run**.
4. Resultado esperado: una tabla con 7 reservas (`a_done_8d`, `a_done_2d`, `a_confirmed`, `a_pending`, `a_retired`, `a_cancelled` y `b_confirmed`).
   - Si aparece `TIKA fixtures aborted, nothing was changed: …`, el mensaje dice exactamente qué falta. No se ha cambiado nada.
5. Puedes repetirlo cuando quieras: primero borra los datos ficticios anteriores (las reservas con dirección `1 Fixture Way, Richmond`, las mascotas `Fixture …` sin reservas y el servicio `fixture-retired-spa`).

Qué deja preparado:

| Cuenta | Datos |
|---|---|
| Cliente A | 3 reservas activas (una confirmada con cambio de precio y mensaje, una pendiente con cambio de precio sin mensaje y otra de un servicio ya retirado), una cancelada y dos completadas (hace 2 y 8 días) |
| Cliente B | 9 mascotas (añadir una más alcanza el límite) y una reserva confirmada |
| Groomer 1 | Asignado a la confirmada de A, a la de B, a las dos completadas (solo ve la de hace 2 días, con una nota interna) y a la cancelada (aparece en *All* y *Today* si es del día, y con el filtro *Cancelled*, sin datos personales) |

> Las pruebas de los niveles 3 y 4 cancelan reservas y desactivan temporalmente al cliente B, lo que cancela su reserva. Vuelve a ejecutar los datos ficticios después.

---

## 5. Acceso, aislamiento y compatibilidad cruzada (`tika-test`)

Con las variables del apartado 2.5 definidas:

```powershell
node supabase/tests/api/access.test.mjs
node supabase/tests/api/frontend-compat.test.mjs
```

Ciclo completo de compatibilidad. Cubre las cuatro combinaciones: frontend anterior o actual, con la BD nueva o con la anterior.

1. Con la migración aplicada: ejecuta los dos scripts. Deben indicar `database version: enforced`.
2. En el SQL Editor de `tika-test`, ejecuta `supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql`.
3. Ejecuta los dos scripts otra vez. Deben indicar `legacy` y pasar también.
4. Vuelve a aplicar la migración, ejecuta la batería SQL y el script de datos ficticios.

### 5.1 Qué comprueba `access.test.mjs`

El acceso del staff al perfil y a las mascotas de un cliente se concede **por cliente y por mascota**: basta con **cualquier** reserva del groomer que esté dentro de su ventana (confirmada, en camino, en curso, o completada hace menos de 7 días). El Groomer 1 suele tener otras reservas del Cliente A, por los datos ficticios o por las pruebas manuales. Por eso la prueba no da por supuesto que una reserva concreta sea la única que concede acceso:

| Bloque | Cómo se aísla |
|---|---|
| 5. Groomer 1 tras cancelar X | El resultado esperado (si sigue viendo al cliente y a la mascota) se **calcula** a partir de las reservas que ve el admin, con la regla aprobada escrita en JavaScript, de forma independiente de las funciones SQL que se prueban. El mensaje indica qué reservas mantienen el acceso. Si una visita completada está saliendo de la ventana de 7 días en ese momento, lo indica con `INFO` y no comprueba ese punto |
| 6a. Se cancela la última reserva que autoriza | Groomer 2, que no tiene reservas. **Precondición:** no ve al cliente ni a la mascota. Tras asignarle P1 ve la reserva, el cliente, la mascota, las notas y el historial; tras cancelarla ya no ve nada de eso y P1 aparece en su lista de canceladas, sin datos personales |
| 6b. Queda otra reserva que autoriza | Groomer 2 con Q1 y Q2 del Cliente B, para la misma mascota. Al cancelar Q1 deja de ver Q1, sus notas y su historial, pero **sigue** viendo al cliente y la mascota. Al cancelar Q2 deja de verlos |

Si una precondición falla (por ejemplo, porque el Groomer 2 tiene reservas de una ejecución anterior), la prueba lo indica como `precondition: … — scenario skipped` y cuenta como fallo, en lugar de dar un falso fallo de seguridad.

**Limpieza garantizada.** Aunque falle una comprobación o el script se detenga, al final:
- cancela todas las reservas que creó, que no se borran;
- deja al Groomer 2 inactivo y al Cliente B activo;
- comprueba ese estado final (`restore: final state …`).

La prueba se niega a empezar si el Groomer 2 está activo. Si una ejecución se interrumpe a la fuerza (por ejemplo, cerrando la terminal), desactívalo desde *Admin → Users* antes de repetirla.

La misma regla se comprueba sin conexión, con PGlite, en el paso 6 de `run-local.mjs`.

### 5.2 Compatibilidad

`frontend-compat.test.mjs` carga con Vite los módulos `src/lib/api/*.js` del frontend actual y los de la Fase 1 (sacados de git en `node_modules/.tika-compat/`, ignorado por git). Lo hace con la URL y la clave de `tika-test` solo para ese proceso, y antes de enviar ninguna petición comprueba que ambos apuntan al proyecto de pruebas. Con `TIKA_COMPAT_SELF_CHECK=1` hace solo esa comprobación, sin conexión.

---

## 6. Interfaz contra `tika-test`

1. Crea `.env.test.local` en la raíz con **solo** la URL y la clave *publishable* de `tika-test`:

   ```
   VITE_SUPABASE_URL=https://<ref-de-tika-test>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key de tika-test>
   ```

   - Está ignorado por git (patrón `.env.*`). Compruébalo con `git check-ignore -v .env.test.local`.
   - No toques `.env.local`.
2. `npm run dev -- --mode test` y abre `http://localhost:5173/tika-web/`. Vite da prioridad a `.env.test.local` sobre `.env.local` en este modo.
3. Comprueba que estás en `tika-test`: inicia sesión con `customer-a@tika-test.invalid`. Esa cuenta no existe en el proyecto principal.

---

## 7. Antes de aplicar en el proyecto principal

El procedimiento completo está en [`docs/production-release.md`](../../docs/production-release.md). Usa dos scripts de solo lectura, que se prueban en el paso 7 de `run-local.mjs`:

- [`supabase/scripts/preflight_20261201120000.sql`](../scripts/preflight_20261201120000.sql): antes de aplicar. Las filas `BLOCKING` deben salir con `ok = true`. Incluye la comprobación de huellas de más abajo y las del bloque D.
- [`supabase/scripts/postflight_20261201120000.sql`](../scripts/postflight_20261201120000.sql): después de aplicar. Todas las filas deben salir con `ok = true`.


La migración comprueba por sí misma que las funciones que reemplaza son idénticas a las de la migración inicial, comparando sus cuerpos sin tener en cuenta los espacios. Si alguna difiere, aborta sin cambiar nada. Para comprobarlo de antemano (solo lectura):

```sql
select p.oid::regprocedure as fn,
       md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as normalized_hash
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (
  ('private','bookings_before_write'), ('private','pets_before_write'), ('private','booking_capacity'),
  ('private','is_assigned_staff'), ('private','staff_can_view_customer'), ('private','staff_can_view_pet'),
  ('public','admin_update_user_access'), ('public','admin_adjust_booking_price'),
  ('public','get_slot_availability'), ('public','update_staff_notes'))
order by 1;
```

Los valores esperados están en el bloque 0 de la migración.
