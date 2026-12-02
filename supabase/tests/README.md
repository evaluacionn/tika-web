# Pruebas de las migraciones de TIKA

Pruebas repetibles de la migración `20261201120000_booking_rules_hardening.sql` (y, de paso, de la inicial). Hay tres niveles:

| Nivel | Archivo | Dónde se ejecuta | Qué demuestra |
|---|---|---|---|
| 1. Local, sin conexión | [`run-local.mjs`](run-local.mjs) | Tu equipo (PostgreSQL 17 en WebAssembly, PGlite) | Backfill sin efectos secundarios, precondiciones, la batería completa y que el rollback deja el esquema idéntico al inicial |
| 2. Batería SQL | [`20261201120000_booking_rules_hardening.test.sql`](20261201120000_booking_rules_hardening.test.sql) | Nivel 1 y **SQL Editor del proyecto de pruebas** | 78 comprobaciones de reglas, RLS, permisos y bloqueos con usuarios simulados. Nunca deja datos |
| 3. Concurrencia por API | [`api/concurrency.test.mjs`](api/concurrency.test.mjs) | Tu equipo contra el **proyecto de pruebas** | Último horario, límites de reservas y mascotas, desactivación de clientes y retirada de groomers con peticiones simultáneas reales |

> **Nunca ejecutes los niveles 2 y 3 en el proyecto principal.** La batería SQL deshace todo al terminar, pero bloquea tablas durante unos segundos y crea usuarios temporales. El nivel 3 crea y cancela reservas reales.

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
   - Usa direcciones de un dominio reservado que no recibe correo, por ejemplo `admin@tika-test.invalid`. Con *Auto Confirm User* no se envía ningún correo, así que no hace falta ningún dato personal.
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
   $env:TIKA_TEST_SECOND_GROOMER_EMAIL = '<groomer 2>'   # sin contraseña: lo gestiona el admin
   node supabase/tests/api/concurrency.test.mjs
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

## 3. Antes de aplicar en el proyecto principal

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
