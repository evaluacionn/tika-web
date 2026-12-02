# Arquitectura de datos con Supabase — TIKA

**Proyecto:** TIKA — Mobile Dog Grooming · **Rama:** `feature/supabase`
**Estado (2026-12-02):** migración inicial (revisión 2) aplicada en el proyecto principal · migración incremental 2 aplicada y verificada en `tika-test`, **pendiente en producción** (sección 10 y [`production-release.md`](production-release.md))
**Migraciones:**
- [`supabase/migrations/20261125000000_initial_schema.sql`](../supabase/migrations/20261125000000_initial_schema.sql) — aplicada; no se modifica.
- [`supabase/migrations/20261201120000_booking_rules_hardening.sql`](../supabase/migrations/20261201120000_booking_rules_hardening.sql) — aplicada en `tika-test`; pendiente en producción.

**Comprobaciones de solo lectura:** [`preflight_20261201120000.sql`](../supabase/scripts/preflight_20261201120000.sql) (antes de aplicar) · [`postflight_20261201120000.sql`](../supabase/scripts/postflight_20261201120000.sql) (después).

**Reversión:**
- [`supabase/scripts/rollback_initial_schema.sql`](../supabase/scripts/rollback_initial_schema.sql) — destructiva.
- [`supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql`](../supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql) — ver la sección 10.6.

**Pruebas:** [`supabase/tests/README.md`](../supabase/tests/README.md)

Este documento parte del análisis previo [`analisis-entidad-crud-seguridad.md`](analisis-entidad-crud-seguridad.md) y lleva su matriz CRUD (sección 4.B) y su regla de seguridad (sección 5) a un esquema PostgreSQL concreto con políticas RLS.

---

## 1. Arquitectura actual (punto de partida)

| Capa | Estado |
|---|---|
| Frontend | React 18.3 + Vite 5 + Tailwind 3, JavaScript/JSX |
| Enrutado | `HashRouter` (`src/main.jsx`) — compatible con GitHub Pages (`base: '/tika-web/'`) |
| Estado | `BookingContext` (Context API) copiado en `sessionStorage` (`tika-booking-draft`) |
| Backend / BD / Auth | Preparados (`src/lib/supabase.js`), todavía sin usar en las pantallas |
| Despliegue | `gh-pages -d dist` |

### 1.1 Datos simulados que se sustituirán en la fase de integración

| Dato simulado | Ubicación | Sustituto |
|---|---|---|
| Catálogo `SERVICES` | `src/data/services.js` | Tabla `services` (SELECT público) |
| `bookingId` aleatorio `TK-NNNNN` | `BookingContext.jsx` → `confirmBooking()` | `bookings.booking_code` (generado por la BD) |
| Confirmación local | `ReviewConfirm.jsx` → `handleConfirm` | RPC `create_booking()`; la pantalla pasará a «Booking received» |
| Precio desde el borrador | `DateLocation.jsx`, `ReviewConfirm.jsx` | `bookings.price` (catálogo + ajustes auditados) |
| `TIME_SLOTS` con `available` fijo | `DateLocation.jsx` | RPC `get_slot_availability()` |
| `APPOINTMENTS` | `StaffDashboard.jsx` | SELECT de `bookings` + `pets` + `profiles` filtrado por RLS |
| «Complete Service» en memoria | `StaffDashboard.jsx` | RPC `set_booking_status()` |
| «Reschedule» sin manejador | `StaffDashboard.jsx` | `reschedule_booking()` (cliente/admin) |

---

## 2. Configuración del cliente

| Elemento | Ubicación |
|---|---|
| Dependencia | `@supabase/supabase-js` ^2.119.2 |
| Variables | `.env.local` (ignorado por Git) · plantilla `.env.example` |
| Cliente | `src/lib/supabase.js` → `supabase`, `isSupabaseConfigured` |

- `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` **son públicas**: Vite las incrusta en el bundle. Toda la seguridad está en la base de datos.
- `flowType: 'pkce'`: las redirecciones de autenticación usan `?code=...` y no chocan con el `#/ruta` de `HashRouter`.
- Nunca se usan en el frontend claves secretas, `service_role` ni contraseñas de PostgreSQL.

---

## 3. Modelo de datos

### 3.1 Diagrama entidad-relación

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1:1 (trigger on signup)"
  PROFILES ||--o{ PETS : "owner_id"
  PROFILES ||--o{ BOOKINGS : "customer_id"
  PROFILES |o--o{ BOOKINGS : "assigned_staff_id (staff)"
  PETS ||--o{ BOOKINGS : "pet_id"
  SERVICES ||--o{ BOOKINGS : "service_id"
  BOOKINGS ||--o| BOOKING_STAFF_NOTES : "booking_id (interno)"
  BOOKINGS ||--o{ BOOKING_STATUS_HISTORY : "booking_id"
  BOOKINGS ||--o{ BOOKING_PRICE_ADJUSTMENTS : "booking_id (admin)"

  PROFILES {
    uuid id PK "= auth.users.id"
    text full_name
    text email "copiado de auth.users"
    text phone "regla US de validation.js"
    app_role role "customer | staff | admin"
    boolean is_active
  }
  SERVICES {
    uuid id PK
    text slug UK "= services.js id"
    numeric price "fuente del precio"
    int duration_minutes
    boolean is_active
  }
  PETS {
    uuid id PK
    uuid owner_id FK
    text name
    text breed
    numeric age_years "admite decimales"
    pet_size size
    pet_temperament temperament
    text notes "sensible: salud"
  }
  BOOKINGS {
    uuid id PK
    text booking_code UK "TK-XXXXXXXX"
    uuid customer_id FK
    uuid pet_id FK
    uuid service_id FK
    uuid assigned_staff_id FK
    booking_status status
    numeric price
    timestamptz scheduled_start
    timestamptz scheduled_end
    text address_line
    text zip
    timestamptz cancelled_at
  }
  BOOKING_STAFF_NOTES {
    uuid booking_id PK
    text notes
    uuid updated_by FK
  }
  BOOKING_STATUS_HISTORY {
    bigint id PK
    uuid booking_id FK
    booking_status from_status
    booking_status to_status
    uuid changed_by FK
  }
  BOOKING_PRICE_ADJUSTMENTS {
    bigint id PK
    uuid booking_id FK
    numeric old_price
    numeric new_price
    text reason "obligatorio"
    uuid adjusted_by FK
  }
```

### 3.2 Tablas

| Tabla | Propósito | Quién la lee |
|---|---|---|
| `profiles` | Perfil, contacto y rol de cada usuario de `auth.users` | Titular · staff de sus citas · admin |
| `services` | Catálogo; fuente del precio y la duración | Público |
| `pets` | Mascotas de cada cliente | Titular · staff de sus citas · admin |
| `bookings` | Entidad principal | Cliente propietario · staff asignado · admin |
| `booking_staff_notes` | **Notas internas** del groomer (nueva en rev. 2) | Staff asignado · admin. **Nunca el cliente** |
| `booking_status_history` | Auditoría de cambios de estado | Mismo público que la reserva |
| `booking_price_adjustments` | **Auditoría de ajustes de precio** (nueva en rev. 2) | Solo admin |

### 3.3 Tipos

| Tipo | Valores |
|---|---|
| `app_role` | `customer`, `staff`, `admin` |
| `pet_size` | `small`, `medium`, `large`, `giant` (`SizeChipGroup.jsx`) |
| `pet_temperament` | `calm`, `nervous`, `active`, `reactive` (`PetCustomerInfo.jsx`) |
| `booking_status` | `pending`, `confirmed`, `on_the_way`, `in_progress`, `completed`, `cancelled` |
| `booking_summary` | Lo que devuelven las RPC de reservas: `id`, `booking_code`, `status`, `price`, `scheduled_start`, `scheduled_end` |

### 3.4 Ciclo de vida de una reserva

```mermaid
stateDiagram-v2
  [*] --> pending : create_booking (cliente)
  pending --> confirmed : assign_booking (admin)
  confirmed --> pending : desasignar (admin) · reprogramación del cliente · baja del groomer
  confirmed --> on_the_way : staff asignado / admin (desde 3 h antes)
  confirmed --> in_progress : staff asignado / admin (desde 3 h antes)
  on_the_way --> in_progress : staff asignado / admin
  in_progress --> completed : staff asignado / admin (tras la hora de inicio)
  pending --> cancelled : cliente (> 24 h) · admin
  confirmed --> cancelled : cliente (> 24 h) · admin
  on_the_way --> cancelled : admin (p. ej. cliente ausente)
  completed --> [*]
  cancelled --> [*]
```

Invariante garantizado por `CHECK` (`bookings_assignment_consistency`): `pending` ⇔ sin groomer; `confirmed`, `on_the_way`, `in_progress` y `completed` ⇒ con groomer asignado.

### 3.5 Reglas de integridad y negocio

| Requisito | Cómo se garantiza |
|---|---|
| Identificadores únicos | `uuid` en todas las tablas. `booking_code` único generado por la BD, solo para mostrar. |
| Precio controlado por la BD | El trigger copia `services.price` en `bookings.price`. La columna no tiene GRANT de escritura. Solo cambia con `admin_adjust_booking_price()`, que exige motivo y lo audita. |
| Duración | `scheduled_end = scheduled_start + duration_minutes`, calculado por el trigger. |
| Zona horaria | Toda regla de calendario usa `America/New_York` (Virginia). |
| Ventana de 90 días | Por **días de calendario** de Virginia: se admite cualquier franja hasta hoy + 90, igual que `getBookingDateBounds()`. |
| Horario | Inicio en :00 o :30, entre 08:00 y 19:00, el mismo día. Las franjas actuales (09:00, 10:30, 13:00, 15:30) cumplen con los 3 servicios. |
| Plazo de 24 h | El cliente solo cancela o reprograma reservas `pending`/`confirmed` que empiezan dentro de más de 24 h. Si reprograma, la nueva hora también debe estar a más de 24 h. |
| Reservas duplicadas | `EXCLUDE bookings_no_pet_overlap`: la misma mascota no puede tener dos reservas activas solapadas. |
| Conflictos del groomer | `EXCLUDE bookings_no_staff_overlap`. |
| Capacidad | Las reservas activas solapadas no pueden superar el número de groomers activos (mínimo 1). Ver 3.6. |
| Perfil completo | No se puede crear una reserva si el cliente no está activo o no tiene nombre y teléfono, que el staff necesita para contactarle. |
| Propiedad de la mascota | El trigger rechaza `pet_id` de otro cliente. |
| Reserva en curso inmutable | Desde `on_the_way` nadie puede editar dirección ni horario por la API, tampoco el admin. |
| Cancelación lógica | `cancel_booking()` rellena `status`, `cancelled_at`, `cancelled_by` y `cancellation_reason`. |
| Eliminación restringida | Sin GRANT de `DELETE` en `bookings` ni `profiles`; FK `RESTRICT` en mascotas, servicios y usuarios con historial. |

### 3.6 Concurrencia

- **Mascota y groomer:** las restricciones `EXCLUDE` son seguras ante transacciones concurrentes por diseño de PostgreSQL.
- **Capacidad:** el trigger toma `pg_advisory_xact_lock` con una clave por día de Virginia antes de contar. Como `bookings_before_write` es una función `VOLATILE`, la consulta de capacidad se ejecuta con una instantánea nueva tras obtener el bloqueo. En `READ COMMITTED`, el nivel por defecto de la Data API, ve las reservas que otra transacción confirmó mientras esperaba. Dos reservas simultáneas para la última plaza no pueden pasar las dos.
- `get_slot_availability()` es orientativa. La garantía la da el trigger en el momento de insertar.

---

## 4. Comparación formularios ↔ esquema (revisión 2)

| Campo del formulario | Valor que envía hoy | Columna | Problema detectado | Corrección |
|---|---|---|---|---|
| `service.id` | slug (`'essential-bath'`) | `services.slug` | Las RPC esperaban un `uuid` | `create_booking` y `get_slot_availability` reciben el **slug** |
| `pet.name` | texto sin límite | `pets.name` 1–60 | Espacios sobrantes | Se recorta (`btrim`) por trigger |
| `pet.breed` | `''` si se deja vacío | `pets.breed` | `''` y `NULL` convivían | `''` → `NULL` por trigger |
| `pet.age` | string de `type="number"` (admite `2.5`) | `pets.age_years` | Era `smallint`: `2.5` fallaba | `numeric(3,1)`, 0–30 |
| `pet.size` | `small`…`giant` | enum `pet_size` | — | Compatible |
| `pet.temperament` | `''` o valor | enum `pet_temperament` | Un enum no admite `''` | **El frontend debe enviar `NULL`** (pendiente de integración) |
| `pet.notes` | texto o `''` | `pets.notes` ≤ 1000 | `''` | `''`/espacios → `NULL` |
| `customer.name` | requerido | `profiles.full_name` | La BD no lo exigía | Obligatorio para reservar; se recorta |
| `customer.phone` | `^[\d\s()+.-]+$`, 10 dígitos o 11 con `1`, máx. 20 | `profiles.phone` | — | Misma regla; obligatorio para reservar; `''` → `NULL` |
| `customer.email` | texto validado con `EMAIL_RE` | `profiles.email` (de `auth.users`) | La regex en BD podía bloquear un alta válida | Se elimina el `CHECK` de formato. El correo de contacto será el de la cuenta |
| `location.address` | requerido, sin mínimo | `bookings.address_line` | La BD exigía ≥ 3 caracteres | 1–200 tras recortar |
| `location.apt` | `''` si vacío | `bookings.address_apt` | `''` | → `NULL` |
| `location.zip` | `^\d{5}(-\d{4})?$` validado sobre el valor recortado, guardado sin recortar | `bookings.zip` | `' 23219 '` fallaba el `CHECK` | Se recorta antes del `CHECK` |
| *(no existe)* | — | `bookings.city` | El formulario no tiene ciudad | Opcional; la ciudad va en la dirección |
| `schedule.isoDate` | `YYYY-MM-DD` | `p_date` | La ventana era `now() + 90 días` (hora exacta) y rechazaba la tarde del día 90 | Ventana por días de calendario |
| `schedule.time` | `'09:00 AM'` | `p_time time` | — | PostgreSQL acepta `'09:00 AM'` directamente |
| `schedule.date` | etiqueta legible | — | Derivada | No se guarda |
| `bookingId` | `TK-NNNNN` local | `booking_code` | — | Lo genera la BD |
| Dashboard: sexo, peso, foto, ciudad | datos ficticios | — | El formulario no los recoge | No se añaden; el panel mostrará `size` y la dirección |

Ajustes que conviene hacer en el frontend durante la integración, sin tocar el diseño: `maxLength` en los campos de texto (60 nombre de mascota, 80 raza, 100 nombre, 200 dirección, 40 apartamento, 1000 notas); temperamento `''` → `null`; edad `''` → `null`. El mínimo de fecha del `<input type="date">` se calcula con la zona del navegador; la BD usa la de Virginia.

---

## 5. Seguridad

### 5.1 Principios

1. **Denegar por defecto.** `REVOKE ALL` en cada tabla y función antes de conceder lo mínimo. Se revoca también el `EXECUTE` que PostgreSQL concede a `PUBLIC` en las funciones.
2. **Tres capas:** GRANT por columna → RLS por fila → triggers de negocio.
3. **Cuentas desactivadas (rev. 2).** Todas las políticas de «fila propia» usan `private.active_uid()`, que devuelve `NULL` si el perfil está desactivado. Un usuario desactivado **con un JWT todavía válido** no ve ni modifica ningún dato privado, tampoco los suyos. Todas las RPC lo rechazan. El frontend puede distinguir este caso con `get_my_access()` y cerrar la sesión.
4. **El rol nunca viene del cliente.** El alta ignora `raw_user_meta_data.role`. `role`, `is_active` y `email` no tienen GRANT y además las bloquea el trigger `profiles_before_write`. Solo `admin_update_user_access()` puede cambiarlas, y un admin no puede cambiar su propio acceso.
5. **Separación de datos internos (rev. 2).** Las notas del staff están en `booking_staff_notes`, que el cliente no puede leer. Los ajustes de precio solo los ve el admin.
6. **Respuestas mínimas (rev. 2).** Las RPC de reservas devuelven `booking_summary`: sin dirección, notas ni identificadores de otros usuarios. `admin_update_user_access` devuelve solo `id`, `role` e `is_active`. `get_slot_availability` devuelve solo booleanos.
7. **Helpers en el esquema `private`**, no expuesto por la Data API. Son `SECURITY DEFINER` con `search_path = ''` y solo devuelven booleanos o el id/rol del propio usuario.
8. **Mensajes neutros:** «Booking not found» tanto si no existe como si es ajena.

### 5.2 Permisos por rol de base de datos (GRANT)

| Objeto | `anon` | `authenticated` |
|---|---|---|
| `profiles` | — | SELECT · UPDATE (`full_name`, `phone`) |
| `services` | SELECT | SELECT · INSERT/UPDATE (columnas del catálogo) · DELETE |
| `pets` | — | SELECT · INSERT (`owner_id` + datos) · UPDATE (datos) · DELETE |
| `bookings` | — | SELECT · INSERT (`customer_id`, `pet_id`, `service_id`, `scheduled_start`, dirección, `customer_notes`) · UPDATE (`scheduled_start`, dirección, `customer_notes`) · **sin DELETE** |
| `booking_staff_notes` | — | SELECT |
| `booking_status_history` | — | SELECT |
| `booking_price_adjustments` | — | SELECT |
| `get_slot_availability()` | EXECUTE | EXECUTE |
| Resto de RPC públicas | — | EXECUTE (cada función comprueba el rol) |
| Esquema `private` | — | USAGE + EXECUTE de los helpers usados por políticas |
| `supabase_auth_admin` | | USAGE en `private` + EXECUTE de los dos triggers de `auth.users` |

`price`, `status`, `booking_code`, `assigned_staff_id`, `cancelled_*`, `role`, `is_active` y las tablas de auditoría **no tienen GRANT de escritura**: solo cambian mediante RPC o trigger.

### 5.3 Políticas RLS por rol de aplicación

Toda condición exige además que la cuenta esté activa.

| Tabla | Cliente | Staff | Admin |
|---|---|---|---|
| `profiles` | Lee y edita su nombre y teléfono | Lee los clientes de sus citas no canceladas | Lee todos; cambia el acceso por RPC |
| `services` | Lee los activos (también `anon`) | Lee los activos | CRUD; DELETE solo si nunca se reservó |
| `pets` | CRUD propio; DELETE solo sin reservas | Lee las mascotas de sus citas no canceladas | CRUD |
| `bookings` | Crea (`pending`), lee las suyas, edita horario y dirección si `pending`/`confirmed` y a más de 24 h | Lee las asignadas; estado y notas por RPC | Lee todas; edita las no iniciadas; asigna, cancela y ajusta precio por RPC |
| `booking_staff_notes` | — | Las de sus reservas asignadas | Todas |
| `booking_status_history` | Las de sus reservas | Las de sus reservas asignadas | Todas |
| `booking_price_adjustments` | — | — | Todas |

### 5.4 Funciones RPC

| Función | Tipo | Quién | Qué hace |
|---|---|---|---|
| `get_my_access()` | DEFINER | Autenticado | Devuelve el rol e `is_active` propios, para detectar una cuenta desactivada |
| `create_booking(pet_id, service_slug, date, time, address, zip, apt?, city?, notes?)` | INVOKER | Cliente activo, admin | Crea la reserva en `pending`; pasa por GRANT, RLS y trigger |
| `reschedule_booking(id, date, time)` | INVOKER | Propietario (> 24 h), admin | Si la reprograma el cliente, vuelve a `pending` sin groomer |
| `cancel_booking(id, reason?)` | DEFINER | Propietario (`pending`/`confirmed`, > 24 h); admin (también `on_the_way`) | Cancelación lógica |
| `set_booking_status(id, status)` | DEFINER | Staff asignado, admin | Transiciones de trabajo con control horario |
| `update_staff_notes(id, notes)` | DEFINER | Staff asignado, admin | Crea, actualiza o borra (texto vacío) la nota interna |
| `assign_booking(id, staff_id \| null)` | DEFINER | Admin | Asigna (→ `confirmed`) o desasigna (→ `pending`); no admite reservas ya empezadas |
| `admin_adjust_booking_price(id, new_price, reason)` | DEFINER | Admin | Ajuste con motivo de 5–500 caracteres, 0–10 000 USD, máx. 2 decimales, no en canceladas; registra precio anterior, nuevo, motivo, autor y fecha |
| `admin_update_user_access(user, role, is_active)` | DEFINER | Admin | Cambia rol o estado. Si se retira a un groomer, sus reservas `confirmed` vuelven a `pending`; se rechaza si tiene una visita en curso |
| `get_slot_availability(service_slug, date, times[])` | DEFINER | Todos | `true`/`false` por franja; máx. 48 franjas |

---

## 6. Compatibilidad con Supabase / PostgreSQL

| Aspecto | Verificación |
|---|---|
| Versión | Probado en PostgreSQL 17 (PGlite), la versión de los proyectos Supabase nuevos. No usa sintaxis exclusiva de PG 17. |
| Extensión | `btree_gist` está disponible en Supabase y se instala en `extensions`. Las clases de operadores por defecto se resuelven sin depender del `search_path`. |
| `auth` | Solo usa `auth.uid()` y triggers `AFTER INSERT/UPDATE` sobre `auth.users`, que es el patrón documentado por Supabase. |
| `SECURITY DEFINER` | Todas con `SET search_path = ''` y nombres totalmente cualificados. El propietario es `postgres` (quien ejecuta el SQL Editor), que es propietario de las tablas, así que esas funciones saltan RLS a propósito y comprueban la autorización ellas mismas. |
| Detección de llamadas de la API | Los triggers usan `current_user in ('anon','authenticated')`: PostgREST ejecuta `SET ROLE` a esos roles. Dentro de una RPC `DEFINER`, `current_user` es `postgres`. |
| Transacción | El archivo va entre `begin`/`commit`: si algo falla, no se aplica nada. |
| Advisors | `function_search_path_mutable`: no debería aparecer. Aparecerán avisos **esperados** de «función `SECURITY DEFINER` ejecutable por `authenticated`/`anon`» para las RPC públicas: son intencionadas y cada una valida el rol. |

---

## 7. Pruebas locales (revisión 2)

Se ejecutaron **solo en local** sobre PostgreSQL 17 en memoria (PGlite + `btree_gist`), con un esquema `auth` simulado y los roles `anon`, `authenticated` y `supabase_auth_admin`. El paso del tiempo se simula moviendo reservas con `session_replication_role = replica`. **Resultado: 104/104 pruebas superadas**, agrupadas así:

| Grupo | Casos principales |
|---|---|
| Alta | El rol de los metadatos se ignora; el nombre se recorta |
| `anon` | Lee el catálogo y la disponibilidad; no accede a reservas, RPC privadas ni `get_my_access` |
| Escalada | Sin cambio de rol, sin RPC de admin, sin cambio de precio del catálogo |
| Formularios | Teléfono en formato del formulario, `''` → `NULL`, edad `2.5`, temperamento `''` rechazado, perfil incompleto rechazado, `'09:00 AM'`, ZIP con espacios, día +90 a las 15:30 aceptado y día +91 rechazado, slug desconocido |
| Conflictos | Solapamiento de mascota, horario, pasado, ZIP inválido, capacidad, disponibilidad coherente |
| Aislamiento | Reservas ajenas invisibles; staff sin asignación no ve nada; sin DELETE; `staff_notes` ya no está en `bookings` |
| Asignación | Solo admin; no a clientes; sin doble asignación del groomer; `confirmed` sin groomer imposible |
| Notas internas | Solo el staff asignado y el admin las leen y escriben; el cliente no |
| Flujo de estados | «Too early», transiciones inválidas, 24 h para cancelar y reprogramar, `completed` antes de empezar, reserva en curso inmutable, historial completo |
| Ajuste de precio | Cliente y staff rechazados; motivo obligatorio y longitud, decimales, negativos, mismo precio, canceladas; auditoría correcta e inmutable; el cliente ve el precio pero no la auditoría |
| Reprogramación y bajas | Reprogramar vuelve a `pending`; retirar a un groomer devuelve sus reservas a `pending` o se rechaza si tiene una visita en curso; el admin cancela `on_the_way`; el admin no cambia su propio acceso |
| Cuentas desactivadas | Con sesión válida: 0 filas en reservas, mascotas, perfil e historial; UPDATE 0 filas; INSERT y RPC rechazados; `get_my_access` informa; un staff desactivado pierde reservas, notas y cambios de estado |
| Reversión | El script elimina todo y la migración se vuelve a aplicar sin errores |

No es posible probar concurrencia real con PGlite (una sola conexión). Ver 3.6.

---

## 8. Riesgos pendientes

1. **Entorno de prueba ≠ Supabase real.** El esquema `auth` estaba simulado. Hay que ejecutar las consultas de verificación de la sección 9 tras aplicar la migración.
2. **Concurrencia de capacidad** verificada por diseño, no con carga real.
3. **La sesión de una cuenta desactivada no se revoca.** Pierde todo acceso a datos, pero el JWT sigue vigente hasta caducar. El frontend debe cerrar sesión cuando `get_my_access()` devuelva `is_active = false`.
4. **Señal de ocupación pública:** `get_slot_availability` permite a `anon` saber si una franja está llena (sin datos personales).
5. **Capacidad conservadora:** cuenta todas las reservas solapadas, no la concurrencia máxima real. Puede rechazar alguna combinación que técnicamente cabría.
6. **Reservas `pending` vencidas** (nadie las asignó) quedan como `pending`: el admin debe cancelarlas. Se puede automatizar más adelante con `pg_cron`.
7. ~~**Acceso del staff a clientes de citas completadas** sin límite temporal.~~ Resuelto en la migración 2 (7 días; sección 10.3).
8. `cancelled_by` y `booking_status_history.changed_by` muestran al cliente el `uuid` (no el nombre) del staff o admin que actuó.
9. **Borrado definitivo** de una reserva desde el panel elimina en cascada sus notas, historial y ajustes. Es coherente con una política de retención, pero hay que tenerlo en cuenta.
10. **Pendiente en el frontend:** temperamento `''` → `null`, `maxLength`, reutilizar mascotas en lugar de crear una nueva por reserva, texto «Booking received».
11. Configuración de Auth (confirmación de correo, contraseñas filtradas, URL de redirección de GitHub Pages) se revisará en la fase de autenticación.

---

## 9. Cómo aplicar la migración desde el SQL Editor (cuando se autorice)

1. **Authentication → Sign In / Providers:** desactivar *Allow anonymous sign-ins*. Si no, un usuario anónimo obtendría el rol `authenticated`.
2. **SQL Editor → New query:** pegar el contenido **completo** de `supabase/migrations/20261125000000_initial_schema.sql` y pulsar **Run**. Resultado esperado: *Success. No rows returned*. Si aparece un error, la transacción se deshace entera: copiar el mensaje y no reintentar a ciegas.
3. **Verificación** (nueva consulta):
   ```sql
   -- 7 tablas con RLS activo
   select tablename, rowsecurity from pg_tables where schemaname = 'public' order by 1;

   -- 3 servicios sembrados
   select slug, price, duration_minutes from public.services order by sort_order;

   -- 2 triggers sobre auth.users
   select tgname from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal;

   -- Permisos de anon / authenticated (comparar con la sección 5.2)
   select grantee, table_name, privilege_type
   from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated')
   order by table_name, grantee, privilege_type;

   -- Ninguna función pública ejecutable por PUBLIC
   select p.proname, p.proacl from pg_proc p
   where p.pronamespace = 'public'::regnamespace order by 1;
   ```
4. **Primer administrador.** Crear el usuario en **Authentication → Users → Add user** (el perfil se crea solo como `customer`) y después:
   ```sql
   update public.profiles set role = 'admin' where email = 'TU_CORREO';
   select id, email, role, is_active from public.profiles where email = 'TU_CORREO';
   ```
   Es la única promoción manual: ningún usuario puede autoasignarse un rol desde la API.
5. **Advisors → Security Advisor:** revisar. Los únicos avisos esperados son los de RPC `SECURITY DEFINER` ejecutables (sección 6).
6. **Si hubiera que empezar de cero:** ejecutar `supabase/scripts/rollback_initial_schema.sql`. **Es destructivo**: borra todas las tablas de TIKA y sus datos, aunque no `auth.users`. Después, volver al paso 2.

---

## 10. Migración incremental 2: endurecimiento de reglas de reserva

**Archivo:** [`20261201120000_booking_rules_hardening.sql`](../supabase/migrations/20261201120000_booking_rules_hardening.sql). Es una sola transacción y **no modifica la migración inicial**. Resuelve estos riesgos de la sección 8: el 3 en parte (reservas de cuentas desactivadas) y el 7 (acceso del staff sin límite temporal).

### 10.1 Reglas de negocio aprobadas

| ID | Regla | Implementación |
|---|---|---|
| B1 | Máximo 4 reservas activas y 10 mascotas por cliente | Contadores con bloqueo consultivo por cliente en `bookings_before_write` y `pets_before_write`. Se aplica también al admin |
| B2 | Desactivar una cuenta cancela sus reservas futuras `pending`/`confirmed`; se rechaza si tiene un servicio en curso | `admin_update_user_access` (misma firma) |
| B3 | Una reserva de un servicio desactivado se puede reprogramar; su cliente sigue viendo el servicio | `private.service_rules()` (`SECURITY DEFINER`) y la política `services: inactive services in own or assigned bookings` |
| B4 | 24 h de antelación mínima para clientes; admin exento | Trigger y `get_slot_availability` (misma firma) |
| B5 | Sin groomers activos no se aceptan reservas. Retirar un groomer (desactivarlo o quitarle el rol) se rechaza si dejaría algún momento futuro con más reservas activas que groomers | `booking_capacity()` devuelve 0, no 1; `private.capacity_conflicts()` en `admin_update_user_access` |
| B7 | La duración contratada se conserva al reprogramar | Nueva columna `bookings.duration_minutes`, rellenada a partir de los datos existentes |
| B8 | El staff ve las reservas completadas durante 7 días; las canceladas solo como lista sin datos personales hasta la fecha prevista | `private.staff_window_allows()` aplicado a reservas, perfiles, mascotas, notas internas e historial; RPC `list_my_cancelled_assignments()` |
| U2 | Motivo interno separado del mensaje al cliente | Columna `booking_price_adjustments.customer_note`, 4.º argumento opcional de `admin_adjust_booking_price` y RPC `get_my_price_adjustments()` |

**RPC nuevas** (solo para `authenticated`): `get_reschedule_availability`, `get_my_price_adjustments` y `list_my_cancelled_assignments`.

**Compatibilidad:** las RPC existentes conservan su nombre y sus argumentos. Por eso el frontend desplegado sigue funcionando antes de publicar el de la Fase 3.

### 10.2 Concurrencia

Los bloqueos se toman siempre en el mismo orden para evitar interbloqueos:
- **Reserva:** perfil del cliente (`FOR SHARE`) → bloqueo consultivo por cliente → bloqueo de capacidad (compartido) → bloqueo consultivo por día.
- **Retirada de un groomer:** perfil (`FOR UPDATE`) → bloqueo de capacidad (exclusivo).

| Carrera | Cómo se evita |
|---|---|
| Dos reservas para el último horario | Ya resuelto en la migración inicial: bloqueo consultivo por día y recuento posterior |
| Un cliente lanza varias reservas a la vez (B1) | Bloqueo consultivo `tika-customer-bookings:<id>`. El recuento posterior ve las reservas confirmadas mientras se esperaba |
| Un cliente crea varias mascotas a la vez (B1) | Bloqueo consultivo `tika-owner-pets:<id>` |
| Desactivación frente a reserva nueva (B2) | La reserva bloquea el perfil `FOR SHARE` y la desactivación lo bloquea `FOR UPDATE`. Si gana la reserva, la desactivación la ve y la cancela; si gana la desactivación, la reserva encuentra la cuenta inactiva |
| Desactivar o cambiar el rol de un groomer frente a asignarlo | La asignación bloquea el perfil del groomer `FOR SHARE` (`private.lock_active_staff`) |

**Retirar un groomer frente a reservas nuevas (resuelto):**
- Las reservas toman el bloqueo consultivo `tika-capacity` en modo **compartido**, así que no se esperan entre sí.
- Retirar un groomer lo toma en modo **exclusivo**, después de bloquear su perfil (el mismo orden que una reserva).
- Por eso la retirada espera a las reservas en curso, y las reservas nuevas esperan a que la retirada termine. La capacidad leída siempre es la vigente al confirmar.
- Además, la retirada se rechaza si dejaría algún momento futuro por encima de la capacidad. Así la regla "nunca más reservas activas que groomers activos" se cumple también sin concurrencia.
- Contrapartida aprobada: para retirar al último groomer hay que cancelar o reprogramar antes sus reservas futuras.

### 10.3 Privacidad del staff (B8)

El staff solo lee directamente las reservas `confirmed`, `on_the_way` e `in_progress`, y las `completed` hasta 7 días después de su fin. La misma regla gobierna lo siguiente:
- el perfil del cliente (`staff_can_view_customer`);
- la mascota (`staff_can_view_pet`);
- las notas internas y el historial (`is_assigned_staff` → `can_view_booking`);
- la escritura de notas (`update_staff_notes`);
- los servicios inactivos (`can_view_booked_service`).

Una reserva cancelada nunca se lee directamente, así que no expone dirección, notas del cliente ni relaciones. El groomer la ve con `list_my_cancelled_assignments()`, que devuelve solo código, servicio, horario y fecha de cancelación, hasta la hora de fin prevista.

### 10.4 Backfill de `duration_minutes`

Para el `UPDATE` de relleno se desactivan solo los tres triggers de `bookings` (validación, `updated_at` e historial) y se reactivan en la misma transacción. Así no cambia `updated_at`, no se añaden filas al historial y no se vuelve a validar nada. El `ALTER TABLE` mantiene un bloqueo exclusivo hasta el `COMMIT`, de modo que la API no puede escribir reservas mientras dura.

Dos restricciones garantizan la coherencia posterior: el rango 15–480 y `scheduled_end - scheduled_start = duration_minutes`.

### 10.5 Precondiciones

El bloque 0 compara el cuerpo de las 10 funciones que se reemplazan (con los espacios normalizados) y el nombre de la política sustituida con la migración inicial. Si hay cualquier diferencia, o si la migración ya está aplicada, aborta antes de cambiar nada.

### 10.6 Rollback y sus limitaciones

[`rollback_20261201120000_booking_rules_hardening.sql`](../supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql) restaura literalmente las definiciones originales. Las pruebas locales comprueban que el esquema queda idéntico al inicial: funciones, políticas, columnas, restricciones y permisos.

**Lo que no se puede restaurar automáticamente:**
- `customer_note` se elimina con su columna. El script incluye la consulta para exportarla antes.
- `duration_minutes` se elimina. `scheduled_end` se conserva.
- Las reservas canceladas por desactivación de la cuenta siguen canceladas, junto con su historial. El script incluye la consulta para localizarlas.
- Si se publica el frontend de la Fase 3, hay que revertirlo **antes** que la base de datos, porque usa las RPC nuevas.

### 10.7 Pruebas

Ver [`supabase/tests/README.md`](../supabase/tests/README.md):
- local con PGlite;
- batería SQL de 78 comprobaciones, validada con 13 mutaciones deliberadas que la batería detecta todas;
- concurrencia por API contra un proyecto de pruebas aislado.
