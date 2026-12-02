# Implementación con Supabase — TIKA

**Proyecto:** TIKA — Mobile Dog Grooming · **Materia:** Nuevas Tendencias Web · **Rama:** `feature/supabase`
**Estado (2026-12-02):** Fases 1–3 completas en local y verificadas en `tika-test` · migración inicial aplicada en el proyecto principal · migración 2 **pendiente en producción** · web publicada todavía anterior a Supabase. Procedimiento de publicación: [`production-release.md`](production-release.md)
**Documentos relacionados:** [`analisis-entidad-crud-seguridad.md`](analisis-entidad-crud-seguridad.md) (análisis CRUD y seguridad) · [`supabase-architecture.md`](supabase-architecture.md) (esquema, RLS y migración)

---

## 1. Resumen

El frontend de TIKA (React 18 + Vite + Tailwind, `HashRouter`, GitHub Pages) pasa de usar datos simulados a trabajar con Supabase:

- **Autenticación real** con Supabase Auth: registro, inicio y cierre de sesión, recuperación de contraseña y confirmación de correo. Usa PKCE y es compatible con `HashRouter`.
- **Catálogo** leído de la tabla `services`. Se elimina `src/data/services.js`.
- **Reservas reales**: el visitante completa el flujo sin cuenta y se le pide iniciar sesión solo para confirmar, sin perder lo que ha escrito. La reserva se crea con la RPC `create_booking`. La base de datos fija precio, propietario, estado (`pending`) y código.
- **Área del cliente** (*My Bookings*, *My Pets*, *Profile*).
- **Staff Dashboard** con datos reales: flujo de estados, notas internas e historial.
- **Administración**: asignación de groomers, cancelación, ajuste de precio auditado, gestión de servicios y gestión de roles.

El esquema remoto **no se modificó**. La migración inicial ya cubría todas las funcionalidades, así que **no fue necesaria ninguna migración incremental**. Se conservan el diseño, los colores, la tipografía, los componentes, el idioma inglés de la interfaz, `HashRouter` y `base: '/tika-web/'`.

---

## 2. Archivos

### 2.1 Creados

| Archivo | Propósito |
|---|---|
| `src/lib/authRedirect.js` | Procesa el retorno `?code=` de Supabase Auth **antes** de montar el router y decide la ruta `#/…` de destino |
| `src/lib/errors.js` | Traduce errores de PostgREST/Postgres/Auth a mensajes en inglés para la interfaz |
| `src/lib/format.js` | Precios y fechas en hora de Virginia; conversión `'09:00 AM'` ↔ `time` |
| `src/lib/api/catalog.js` | `services`: lectura pública; altas y ediciones de admin |
| `src/lib/api/account.js` | Perfil propio, `get_my_access`, CRUD de mascotas |
| `src/lib/api/bookings.js` | Reservas, disponibilidad, historial, notas internas, RPC de staff y admin |
| `src/lib/api/admin.js` | Listado de perfiles y `admin_update_user_access` |
| `src/context/AuthContext.jsx` | Sesión, perfil y rol centralizados; acciones de autenticación |
| `src/context/ServicesContext.jsx` | Catálogo activo con estados de carga y error |
| `src/hooks/useSlotAvailability.js` | Disponibilidad de franjas mediante `get_slot_availability` |
| `src/data/bookingStatus.js`, `petOptions.js`, `timeSlots.js` | Etiquetas de estados, tamaños, temperamentos y franjas (sin datos de negocio) |
| `src/components/auth/RequireAuth.jsx` | Protección de rutas por sesión y rol (apoyo de UX; la autorización real está en RLS) |
| `src/components/layout/AuthCard.jsx`, `AccountLayout.jsx`, `AdminLayout.jsx` | Contenedores con la estética de TIKA |
| `src/components/ui/Alert.jsx`, `LoadingState.jsx`, `StatusBadge.jsx`, `TimeSlotGroup.jsx`, `CatalogStatus.jsx` | Estados de carga, error y vacío; insignias; franjas reutilizables |
| `src/components/booking/StatusHistory.jsx`, `RescheduleForm.jsx` | Historial y reprogramación (cliente y admin) |
| `src/components/account/PetForm.jsx` | Formulario de mascota |
| `src/components/staff/StaffNotes.jsx`, `AdminBookingControls.jsx` | Notas internas; asignación, cancelación y ajuste de precio |
| `src/pages/auth/Login.jsx`, `SignUp.jsx`, `ForgotPassword.jsx`, `ResetPassword.jsx` | Pantallas de autenticación |
| `src/pages/account/MyBookings.jsx`, `BookingDetail.jsx`, `MyPets.jsx`, `Profile.jsx` | Área del cliente |
| `src/pages/admin/AdminServices.jsx`, `AdminUsers.jsx` | Administración |
| `docs/supabase-implementation.md` | Este documento |

### 2.2 Modificados

| Archivo | Cambio |
|---|---|
| `src/main.jsx` | Espera a `processAuthRedirect()` antes de renderizar `HashRouter` |
| `src/App.jsx` | Proveedores Auth → Services → Booking; rutas nuevas protegidas; carga diferida (`React.lazy`) de las áreas privadas |
| `src/lib/supabase.js` | `detectSessionInUrl: false`, porque el callback se procesa de forma controlada |
| `src/context/BookingContext.jsx` | El borrador guarda el *slug* del servicio y no su precio; traspaso temporal a la pestaña del email de confirmación; limpieza al cerrar sesión; datos del cliente rellenados desde el perfil |
| `src/utils/validation.js` | Mismas reglas que antes y además los límites de las columnas de la BD; fecha mínima en hora de Virginia; validaciones de autenticación y del formulario de servicios |
| `src/pages/public/Home.jsx`, `Services.jsx`, `booking/SelectService.jsx` | Catálogo desde la BD con estados de carga, error y vacío |
| `src/pages/booking/PetCustomerInfo.jsx` | Mascotas guardadas; `maxLength`; correo de la cuenta en solo lectura |
| `src/pages/booking/DateLocation.jsx` | Disponibilidad real; precio del catálogo |
| `src/pages/booking/ReviewConfirm.jsx` | Inicio de sesión requerido para confirmar; creación real; protección ante doble envío |
| `src/pages/booking/Confirmation.jsx` | «Booking Received!», leído de la BD por id |
| `src/pages/staff/StaffDashboard.jsx` | Datos reales; filtros; búsqueda; acciones; mismo diseño de lista y detalle |
| `src/components/layout/TopNavBar.jsx`, `StaffTopBar.jsx` | Enlaces de cuenta y del portal; cierre de sesión; navegación de admin |
| `src/components/ui/FormField.jsx` | Props `readOnly`, `disabled`, `autoComplete`, `step`, `hint`; `maxLength` en `textarea` |
| `src/components/ui/SizeChipGroup.jsx` | Usa las opciones compartidas de `petOptions.js` |
| `README.md` | Descripción actualizada y enlaces a la documentación |

**Eliminado:** `src/data/services.js` (el catálogo simulado deja de ser la fuente de verdad).
**Dependencias:** no se instaló ninguna dependencia nueva en el proyecto (solo `@supabase/supabase-js`, de la fase anterior). Playwright y PGlite se usaron solo en un directorio temporal de pruebas, fuera del repositorio.

---

## 3. Funcionalidades

### 3.1 Autenticación

| Función | Implementación |
|---|---|
| Registro | `/signup` → `auth.signUp` con `full_name` en metadatos. El trigger de la BD crea el perfil siempre como `customer` |
| Confirmación de correo | Si está activa: pantalla «Check your email» con opción de reenvío. Si no: sesión inmediata |
| Inicio de sesión | `/login`. Mensajes específicos para credenciales incorrectas y correo sin confirmar (con reenvío) |
| Cierre de sesión | Barra pública y barra del portal (`scope: 'local'`). Borra el borrador y sus datos personales |
| Recuperación | `/forgot-password` → enlace por correo → `/reset-password`. El mensaje es el mismo exista o no la cuenta |
| Persistencia | El SDK guarda y renueva la sesión (`persistSession`, `autoRefreshToken`) |
| Cuentas desactivadas | `get_my_access()` → si `is_active = false` se cierra la sesión y se informa. RLS ya bloquea los datos |
| Rutas privadas | `RequireAuth` redirige a `/login?next=…` y comprueba el rol (`/staff`: staff/admin; `/admin/*`: admin) |

**Callback PKCE + HashRouter.** Supabase vuelve a `https://…/tika-web/?code=…`. `src/main.jsx` ejecuta `processAuthRedirect()` **antes** de montar el router. Esa función intercambia el código, elimina `?code` de la URL con `history.replaceState` y fija el destino en el fragmento: `#/reset-password` para recuperación, la ruta `next` guardada o `#/account/bookings`, o `#/login` con un mensaje si el enlace falla. El destino solo admite rutas internas que empiezan por `/`, para evitar redirecciones abiertas. La URL de retorno es `window.location.origin + BASE_URL`, que coincide exactamente con las dos Redirect URLs autorizadas.

### 3.2 Reserva

1. El visitante elige servicio, mascota, datos de contacto, fecha y franja. El borrador vive en `sessionStorage`, como antes.
2. Cada franja consulta su disponibilidad con `get_slot_availability`. Las franjas ocupadas se desactivan.
3. En la revisión, si no hay sesión se ofrece *Sign In* o *Create Account*. Antes de salir se copia el borrador a `localStorage` durante un máximo de 24 h, por si el usuario continúa desde el correo de confirmación en otra pestaña. Esa copia se consume una vez y se borra.
4. Con sesión, *Confirm Booking* hace, en este orden:
   1. actualiza `full_name` y `phone` del perfil (las únicas columnas permitidas);
   2. crea la mascota, o reutiliza y actualiza la elegida, sin enviar `owner_id`;
   3. llama a `create_booking(p_pet_id, p_service_slug, p_date, p_time, p_address_line, p_zip, p_address_apt)`.
   Un `useRef` bloquea el doble clic. El id de la mascota creada se guarda para que un reintento no la duplique.
5. Solo cuando Supabase devuelve la reserva se navega a `/booking/confirmation/:id`, que la vuelve a leer desde la BD, y se borra el borrador.

### 3.3 Área del cliente

- **My Bookings:** próximas y pasadas/canceladas, con estado, código, servicio, mascota y precio.
- **Detalle:** datos, historial de estados y, si está `pending`/`confirmed` y faltan más de 24 h, opciones para *Reschedule* (con disponibilidad), *Edit Address* o *Cancel Booking* (cancelación lógica con motivo opcional).
- **My Pets:** alta, edición y borrado. El borrado se rechaza con un mensaje claro si la mascota tiene historial (FK `RESTRICT`).
- **Profile:** nombre y teléfono editables; correo y tipo de cuenta en solo lectura; cambio de contraseña.

### 3.4 Staff Dashboard (`/staff`)

- Lista de citas por rango (*Today*, *Upcoming*, *Past*, *All*), filtro por estado y búsqueda por mascota, cliente, dirección o código.
- Detalle con el diseño original:
  - horario y servicio;
  - cliente con enlaces `tel:` y `sms:` (antes eran botones sin acción);
  - dirección;
  - alergias, temperamento y notas del cliente;
  - **notas internas** (`booking_staff_notes`, invisibles para el cliente);
  - **historial de estados**.
- Acción principal según el estado: *Start Trip* → *Start Service* → *Complete Service*, mediante `set_booking_status`.
- **Solo admin:**
  - ve todas las citas;
  - asigna o desasigna groomer (`assign_booking`);
  - cancela, también citas `on_the_way` (`cancel_booking`);
  - ajusta el precio con motivo obligatorio y ve el historial de ajustes (`admin_adjust_booking_price`);
  - reprograma.

### 3.5 Administración

- **`/admin/services`:** crear, editar, activar/desactivar y eliminar. La eliminación solo funciona si el servicio nunca se reservó; si no, se indica que se desactive. Los cambios de precio afectan solo a reservas nuevas.
- **`/admin/users`:** búsqueda; cambio de rol y activación/desactivación con confirmación, mediante `admin_update_user_access`. La fila propia está bloqueada. No existe borrado de cuentas.

---

## 4. Operaciones CRUD por rol

| Recurso | Visitante (`anon`) | Cliente | Staff | Admin |
|---|---|---|---|---|
| Servicios | **R** activos | **R** activos | **R** activos | **C R U D** (D solo si nunca se reservó) · activar/desactivar |
| Perfil | — | **R U** propio (nombre, teléfono) | **R U** propio · **R** clientes de sus citas | **R** todos · rol y activación por RPC |
| Mascotas | — | **C R U D** propias (D sin historial) | **R** de sus citas | (permitido por RLS; sin pantalla propia) |
| Reservas | disponibilidad (solo booleanos) | **C** · **R** propias · **U** fecha y dirección (> 24 h) · **cancelar** | **R** asignadas · **U** estado | **R** todas · asignar · reprogramar · cancelar · ajustar precio |
| Notas internas | — | — | **C R U D** de sus citas | **C R U D** |
| Historial de estados | — | **R** de sus reservas | **R** de sus citas | **R** |
| Ajustes de precio | — | — | — | **C** (RPC) · **R** |
| Borrado físico de reservas | — | — | — | **Nadie desde la app** (solo SQL, según la política de retención) |

No se añadió ningún permiso que no estuviera en la migración. Las operaciones que RLS permite pero que no tienen pantalla, como que el admin cree mascotas o reservas en nombre de un cliente, se dejaron fuera para no ampliar el alcance.

---

## 5. Seguridad

| Riesgo | Medida |
|---|---|
| Claves expuestas | Solo la *publishable key* en `.env.local` (ignorado por Git); `.env.example` sin valores reales. Ninguna clave secreta ni `service_role` en el código |
| Autorización solo en el frontend | `RequireAuth` es solo UX. Cada lectura y escritura pasa por GRANT + RLS + triggers o RPC con comprobación de rol |
| Manipulación del precio | El frontend nunca envía `price`. El precio sale del catálogo y solo cambia con un ajuste auditado de admin |
| Escalada de privilegios | El registro ignora el rol enviado. El perfil solo permite `full_name` y `phone`. Los roles se cambian únicamente con la RPC de admin |
| Acceso a datos ajenos | Todas las consultas filtran por el usuario y RLS lo garantiza: las reservas ajenas no llegan al navegador |
| Notas internas | Tabla separada y nunca consultada desde las pantallas del cliente |
| Doble envío y conflictos | Bloqueo en el cliente + `EXCLUDE` y control de capacidad en la BD; errores traducidos («This time slot is no longer available») |
| Datos personales en el navegador | El borrador se borra al confirmar y al cerrar sesión. El traspaso a `localStorage` caduca en 24 h y se consume una vez |
| Redirecciones | `next` solo acepta rutas internas; las URLs de retorno coinciden con la lista permitida de Supabase |
| Errores técnicos | `toUserMessage` oculta los detalles de SQL y muestra mensajes comprensibles |

---

## 6. Pruebas

### 6.1 Ejecutadas (todas superadas)

| Suite | Entorno | Resultado | Qué verifica |
|---|---|---|---|
| Esquema SQL | PostgreSQL 17 local (PGlite), migración real | **104/104** | RLS, GRANT, triggers, RPC, aislamiento, desactivación, conflictos, auditoría y *rollback* |
| Contrato frontend ↔ BD | **Proyecto remoto**, rol `anon`, solo lectura | **26/26** | Cada `select` del código (columnas y relaciones embebidas por FK), columnas de cada escritura y firma de cada RPC son válidas. Con `anon`, todo lo privado responde `42501`. Incluye 3 controles negativos que prueban que la técnica detecta errores |
| Funciones puras | Node, zona horaria Europe/Madrid | **31/31** | Hora de Virginia (incluido el cambio de horario de verano), límites de fecha, validaciones con decimales, mensajes de error, regla de 24 h |
| Interfaz real | Build de producción + Chromium + **proyecto remoto** como visitante | **26/26** | Catálogo desde la BD; flujo de reserva completo hasta el inicio de sesión; disponibilidad real; el borrador sobrevive a la recarga y se traspasa; credenciales incorrectas rechazadas; 4 rutas privadas redirigen a login; callback `?code` inválido y `#error=` gestionados; sin desbordamiento a 375 y 768 px; sin errores en consola |
| Interfaz privada | Build de producción + Chromium + **backend simulado** | **33/33** | Ver el detalle abajo |

La suite de interfaz privada comprueba lo siguiente:

- Cliente:
  - el doble clic crea **una** sola reserva;
  - `create_booking` no envía precio, estado, propietario ni código;
  - la mascota se envía sin `owner_id`;
  - el perfil solo actualiza nombre y teléfono;
  - el borrador se borra tras la confirmación;
  - la cancelación es lógica, por RPC y nunca con `DELETE`;
  - las próximas reservas se ordenan de la más cercana a la más lejana;
  - un cliente que entra en `/staff` ve una página de acceso restringido.
- Staff:
  - no ve los controles de admin;
  - *Start Trip* llama a `set_booking_status`;
  - las notas se guardan por RPC;
  - la búsqueda filtra.
- Admin:
  - el precio solo cambia con la RPC auditada y nunca con un `PATCH` directo;
  - desactivar un servicio envía únicamente `is_active`;
  - los roles solo cambian por RPC;
  - no puede modificar su propia fila.

Además, `npm run build` termina sin errores ni avisos. El bundle principal ocupa 491 kB (139 kB gzip) y las áreas privadas se cargan aparte.

> El backend simulado (intercepción de peticiones de Playwright) sirve para verificar el renderizado y **qué envía** el frontend. Que la BD rechace las operaciones no autorizadas lo demuestran las 104 pruebas SQL y las 26 de contrato remoto.

### 6.2 Pendientes: requieren cuentas reales (no se crearon usuarios en el proyecto remoto)

Lista para ejecutar después de crear las cuentas de prueba de la sección 8:

1. [ ] Registro de cliente → correo de confirmación → enlace → sesión iniciada en `#/account/bookings`.
2. [ ] Iniciar sesión, recargar la página → la sesión se mantiene. Cerrar sesión → vuelve a la parte pública.
3. [ ] *Forgot password* → enlace → `#/reset-password` → nueva contraseña.
4. [ ] Reserva completa como visitante → *Create Account* → confirmar correo → volver a la revisión → *Confirm Booking* → la fila aparece en **Table Editor → bookings** con `status = pending` y el precio del catálogo.
5. [ ] *My Bookings* → detalle → reprogramar, editar dirección y cancelar (> 24 h). Comprobar `booking_status_history`.
6. [ ] Admin → `/staff` → asignar groomer → la reserva pasa a `confirmed`.
7. [ ] Staff → solo ve sus citas → *Start Trip* (desde 3 h antes) → *Start Service* → *Complete Service* → notas internas.
8. [ ] Cliente B no ve reservas ni mascotas del cliente A (con dos navegadores).
9. [ ] Solicitud directa a la API con el token del cliente (consola del navegador, sesión iniciada como cliente; sustituir `<ID>` por una reserva propia y `<PUBLISHABLE_KEY>` por la clave pública):
   ```js
   const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))
   const token = JSON.parse(localStorage.getItem(key)).access_token
   const api = (path, method, body) => fetch(`https://mqpvmaebgycmzqbmbzym.supabase.co/rest/v1/${path}`, {
     method, body: JSON.stringify(body),
     headers: { apikey: '<PUBLISHABLE_KEY>', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
   }).then((r) => r.json()).then(console.log)
   api('bookings?id=eq.<ID>', 'PATCH', { price: 1 })                 // esperado: 42501 permission denied
   api('profiles?select=id', 'GET')                                  // esperado: solo el perfil propio
   api('rpc/admin_update_user_access', 'POST', { p_user_id: '<ID>', p_role: 'admin', p_is_active: true }) // esperado: Not authorized
   ```
10. [ ] Admin → `/admin/services` → desactivar un servicio → desaparece del catálogo público.
11. [ ] Admin → `/admin/users` → desactivar una cuenta → esa cuenta pierde el acceso al recargar.

---

## 7. Configuración manual pendiente en Supabase

1. **Correo saliente (importante).** El SMTP integrado de Supabase solo envía a direcciones del equipo del proyecto y con un límite muy bajo por hora. Para clientes reales hay que configurar un SMTP propio en **Authentication → Emails → SMTP Settings**. Para la entrega académica bastan direcciones del equipo o cuentas creadas desde el panel con el correo ya confirmado.
2. **Confirm email.** Decidir si se mantiene activo (recomendado). La app funciona con ambas opciones.
3. **URL Configuration:** Site URL `https://evaluacionn.github.io/tika-web/` y Redirect URLs `https://evaluacionn.github.io/tika-web/` y `http://localhost:5173/tika-web/` (ya configurado, según lo indicado).
4. **Anonymous sign-ins:** desactivado (ver la arquitectura, sección 9).
5. **Política de contraseñas:** la app exige 8 caracteres como mínimo. Si Supabase exige más, se muestra su mensaje.
6. **Primer administrador:** promoción manual por SQL (sección 8).

---

## 8. Cuentas de prueba (no se crearon; instrucciones)

Usa direcciones que controles. Puedes usar alias con `+` de tu propio correo, por ejemplo `tu.correo+cliente@gmail.com`. No uses datos personales reales en mascotas, teléfonos ni direcciones: teléfonos `555`, direcciones ficticias de Virginia.

1. **Authentication → Users → Add user → Create new user**, marcando *Auto Confirm User*. Crea tres usuarios: cliente, groomer y admin. El trigger crea los tres perfiles como `customer`.
2. **SQL Editor** — solo para el primer admin:
   ```sql
   update public.profiles set role = 'admin', full_name = 'Test Admin'
   where email = 'tu.correo+admin@gmail.com';
   ```
3. Inicia sesión en la app como admin → **Users** (`/admin/users`) → cambia el groomer a **Staff**. Así no hace falta más SQL.
4. Al terminar las pruebas, desactiva las cuentas desde `/admin/users`. Las reservas de prueba se pueden cancelar desde la app. El borrado físico solo se hace desde SQL y es destructivo.

---

## 9. Ejecutar en local

```bash
cd tika-web
npm install
cp .env.example .env.local     # completar VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY
npm run dev                    # http://localhost:5173/tika-web/
npm run build && npm run preview   # probar el build de producción (http://localhost:4173/tika-web/)
```

La URL de desarrollo debe ser exactamente `http://localhost:5173/tika-web/`, porque es la Redirect URL autorizada. Si Vite usa otro puerto, los enlaces de correo volverán a la Site URL.

---

## 10. Despliegue en GitHub Pages (no ejecutado)

El procedimiento completo, con copias de seguridad, preflight, migración, merge, deploy, verificación y rollback, está en [`production-release.md`](production-release.md). Resumen:

1. La migración 2 se aplica primero en la BD principal (la web publicada no usa la BD).
2. Merge *fast-forward* de `feature/supabase` en `main` y push. `main` no publica nada.
3. `npm run build` en modo producción (usa `.env.local`; `.env.test.local` no se carga). Se verifica que el paquete apunta a `mqpvmaebgycmzqbmbzym` y no a `tika-test`, y se publica ese mismo `dist` con `npx gh-pages -d dist`.
4. Las pruebas posteriores están en la sección 11.1 de ese documento. Para volver a la web anterior se republica `gh-pages@fa8aec5`.

`HashRouter` evita los 404 de GitHub Pages al recargar rutas internas. No hace falta `404.html`.

---

## 11. Problemas y limitaciones detectados

| # | Limitación | Impacto / propuesta |
|---|---|---|
| 1 | Los enlaces de correo (PKCE) deben abrirse en el **mismo navegador** donde se pidieron | En otro navegador el correo queda confirmado igualmente y la app pide iniciar sesión con un mensaje claro |
| 2 | La sesión se guarda en `localStorage` (comportamiento estándar del SDK) | Riesgo ante un posible XSS. GitHub Pages no permite cabeceras CSP; se podría añadir una CSP por `<meta>` |
| 3 | El borrador puede quedar hasta 24 h en `localStorage` si el usuario abandona el registro | Se borra al confirmar, al cerrar sesión o al caducar |
| 4 | La disponibilidad al reprogramar contaba la propia reserva | **Resuelto** con la migración 2 (`get_reschedule_availability`) y la Fase 3 (`useRescheduleAvailability`) |
| 5 | La capacidad es conservadora y la disponibilidad orientativa | La BD es quien decide al insertar |
| 6 | El dashboard carga como máximo 200 citas por rango | Suficiente para el volumen actual; se podría paginar |
| 7 | Las reservas `pending` vencidas no se cierran solas | El admin las cancela; se podría automatizar con `pg_cron` |
| 8 | El cliente no ve el nombre del groomer asignado | Decisión de RLS (minimización de datos) |
| 9 | Sin pagos ni notificaciones por correo de cambios de estado | Fuera del alcance definido |
| 10 | Las pruebas autenticadas se han hecho en `tika-test` (SQL, concurrencia, acceso, compatibilidad y manuales). En producción quedan las de la sección 11.1 de `production-release.md` | Tras publicar |

---

## 12. Migración incremental 2 (aplicada en `tika-test`, pendiente en producción)

| Archivo | Propósito |
|---|---|
| `supabase/migrations/20261201120000_booking_rules_hardening.sql` | Reglas de negocio B1–B8 y U2. Diseño en `supabase-architecture.md`, sección 10 |
| `supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql` | Reversión, con sus limitaciones documentadas |
| `supabase/tests/` | Pruebas locales (PGlite), batería SQL y concurrencia por API. Ver su `README.md` |

**Orden de despliegue** (cuando se autorice):
1. Proyecto de pruebas: aplicar las migraciones y ejecutar la batería SQL y la prueba de concurrencia.
2. Proyecto principal: aplicar la migración 2. Es compatible con el frontend publicado.
3. Fase 3 del frontend.

**Efectos visibles en el frontend actual tras aplicar la migración** (antes de la Fase 3):
- El staff deja de ver en *Today* y *All* las citas canceladas y las completadas hace más de 7 días.
- Las franjas a menos de 24 h aparecen como no disponibles para los clientes.
- Los nuevos límites (4 reservas activas, 10 mascotas, sin groomers activos no hay reservas) se muestran con el mensaje de la base de datos, que ya está en inglés y es apto para el usuario.

---

## 13. Fase 3: frontend de las reglas de la migración 2 (local, no publicado)

**Principio:** la interfaz solo presenta una regla nueva (límites, contadores, antelación de 24 h, mensajes de precio para el cliente, ventana del staff) cuando la base de datos la aplica. Lo detecta `useBookingRules()` con una llamada inocua a `list_my_cancelled_assignments()`:

| Respuesta | Estado |
|---|---|
| Éxito o permiso denegado | `enforced` |
| Función inexistente (`PGRST202`) | `legacy` |
| Cualquier otra cosa, como un fallo de red | `unknown`, que se trata como "no presentar" y no se guarda en caché |

**Degradación controlada** (`src/lib/schemaSupport.js`). Solo se usa una alternativa cuando la BD dice que no existe esa función o columna concreta. Los errores de autorización, RLS, validación, reglas de negocio y red se propagan siempre.

| Elemento de la migración 2 | Sin la migración |
|---|---|
| `get_reschedule_availability` | `get_slot_availability`, el comportamiento anterior |
| `get_my_price_adjustments` | Sección de cambios de precio oculta |
| `list_my_cancelled_assignments` | Lista de visitas canceladas oculta |
| Columna `customer_note` | El admin ve solo el motivo interno y el campo de mensaje se oculta |
| `admin_adjust_booking_price` con mensaje | **Error explícito, y el precio no cambia.** El mensaje nunca se descarta. Sin mensaje se envían los 3 argumentos originales, válidos en ambas versiones |
| Columna `duration_minutes` | No se lee. La duración se calcula a partir del horario, que es equivalente por la restricción `bookings_duration_matches_schedule` |

| Área | Archivos |
|---|---|
| Reglas y constantes (contrastadas con la migración en las pruebas unitarias) | `src/data/bookingRules.js`, `src/data/accessChange.js` |
| Compatibilidad y API | `src/lib/schemaSupport.js`, `src/lib/api/capabilities.js`, `src/lib/api/bookings.js`, `src/lib/errors.js` |
| Hooks | `useBookingRules`, `useActiveBookingLimit` (aviso del límite desde el primer paso), `useRescheduleAvailability` (en `useSlotAvailability.js`), `useNow`, `useInstantReached` (en `useClock.js`) |
| Pantallas | `DateLocation`, `ReviewConfirm`, `PetCustomerInfo`, `MyBookings`, `MyPets`, `BookingDetail` (+ `PriceAdjustments`), `RescheduleForm`, `StaffDashboard` (canceladas del groomer integradas en la lista como entradas restringidas: `src/data/staffDashboard.js`), `StaffNotes`, `AdminBookingControls`, `AdminUsers` |
| Pruebas | `tests/unit/` (`npm run test:unit`), `supabase/tests/api/access.test.mjs`, `supabase/tests/api/frontend-compat.test.mjs`, `supabase/tests/seed/tika-test-fixtures.sql` y los pasos 5a–5c de `run-local.mjs` |

**Pruebas manuales de la Fase 3 en `tika-test`:** superadas el 2026-12-02. Cubren límites de reservas y mascotas, aviso temprano, duraciones en móvil, mensajes de precio, vistas de admin, groomer y cliente, rechazo de la retirada del último groomer y teclado en *My Pets* y el Staff Portal. Detalle y limitaciones en `production-release.md`, secciones 12.1 y 12.1.1.

**Pruebas automáticas de la Fase 3:** `npm run test:unit` (35), `run-local.mjs` (10 pasos con PGlite, incluidos el acceso del staff por cliente y el preflight y postflight), `access.test.mjs` y `frontend-compat.test.mjs` contra `tika-test` (superadas el 2026-12-02 en el modo `enforced`).

**Panel de staff:** las visitas canceladas del groomer (`list_my_cancelled_assignments`) se integran en la lista principal como entradas restringidas: en *All*, en *Today* (las del día) y con el filtro *Cancelled*; nunca en *Upcoming* ni en *Past*. No muestran datos personales ni ofrecen acciones.

**Orden de despliegue:** primero la migración 2 en el proyecto principal. Después, el frontend de la Fase 3 (ver `production-release.md`). Las dos capas se pueden revertir por separado: el frontend de la Fase 3 funciona con la BD anterior y el de la Fase 1 funciona con la nueva.
