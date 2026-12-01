# Análisis de entidad, matriz CRUD y seguridad — TIKA

**Proyecto:** TIKA — Mobile Dog Grooming · **Materia:** Nuevas Tendencias Web · **Autor:** Lucca Maida
**Base del análisis:** código fuente actual del repositorio `tika-web` (React 18.3 + React Router 6.26 con `HashRouter`, Vite 5, Tailwind 3), incluido `package.json`. El código no se modificó.

> **Convención usada en todo el documento**
> - **IMPLEMENTADO:** funciona en el código actual.
> - **SIMULADO:** se ve en la interfaz, pero usa datos ficticios o solo vive en el navegador.
> - **PROPUESTO:** no existe todavía; es una recomendación para cuando haya backend.
>
> Las referencias `archivo L00` indican el número de línea en el código actual.

---

## 1. Descripción del sistema

TIKA es una aplicación web de reservas para un servicio de *grooming* canino a domicilio en Virginia (EE. UU.). El cliente navega por un sitio público (`/`, `/services`, `/how-it-works`, `/about`, `/faq`) y completa un flujo de reserva de cinco pasos: servicio → mascota y cliente → fecha y dirección → revisión → confirmación (`src/App.jsx` L29-33). También hay un portal interno, `/staff` (`App.jsx` L35), donde el personal ve las citas del día.

**Limitaciones actuales.** `package.json` solo declara `react`, `react-dom` y `react-router-dom` como dependencias de ejecución. **No hay backend, API, base de datos ni autenticación**, como confirma el propio `README.md`. La reserva vive en un Context de React y se copia en el `sessionStorage` de la pestaña. Al confirmarla, no se envía a ningún servidor. El portal del staff muestra un arreglo fijo de citas ficticias que no tiene ninguna relación con las reservas reales del flujo.

El proyecto está **configurado para publicarse en GitHub Pages**: script `deploy: gh-pages -d dist` en `package.json` L10-11 y `base: '/tika-web/'` en `vite.config.js` L6. Por eso, cualquier ruta de la aplicación, incluida `/#/staff`, queda accesible para cualquiera que conozca la URL publicada.

---

## 2. Entidad principal: `Booking` (Reserva)

### 2.1 Justificación

`Booking` es la entidad principal porque es el único objeto de negocio que la aplicación crea, modifica y confirma:

- Es el estado global de la aplicación. `EMPTY_BOOKING` define su forma (`src/context/BookingContext.jsx` L10-17) y `BookingProvider` envuelve todas las rutas (`App.jsx` L21).
- Las cinco páginas de `src/pages/booking/` y la página pública `Services` (L7-13) la leen o la escriben mediante `useBooking()`.
- Agrupa todos los demás datos del proceso: servicio, mascota, cliente, ubicación y horario. Ninguno de ellos tiene identidad ni almacenamiento propio.

El catálogo `SERVICES` (`src/data/services.js` L9-58) es de solo lectura. El arreglo `APPOINTMENTS` (`src/pages/staff/StaffDashboard.jsx` L11-48) es un conjunto de datos ficticios aislado. Por eso ninguno de los dos se elige como entidad principal.

### 2.2 Tabla de atributos

El proyecto está escrito en JavaScript, sin TypeScript ni PropTypes, así que **ningún tipo está declarado**. Todos los tipos se **infieren** del valor inicial, de los controles del formulario y de las validaciones. La columna «Obligatorio» indica dónde se exige el campo: en `src/utils/validation.js` (V), en las comprobaciones de paso de `BookingContext.jsx` L65-69 (G) o en la propia interfaz (UI).

| Campo | Tipo de dato (inferido) | Descripción | Obligatorio | Sensible |
|---|---|---|---|---|
| `service` | objeto \| `null` | Copia **completa** del elemento del catálogo elegido (`SelectService.jsx` L24, `Services.jsx` L11) | Sí — G `hasService` | No |
| `service.id` | string | `essential-bath`, `full-grooming` o `vip-treatment` | Sí | No |
| `service.name`, `service.tagline` | string | Nombre comercial y descripción corta | Sí | No |
| `service.price` | number | Precio base en USD (50, 85 o 130); se usa para calcular el total | Sí | No, pero **crítico para la integridad** |
| `service.priceLabel`, `service.duration`, `service.durationShort` | string | Textos de precio y duración que se muestran en pantalla | Sí | No |
| `service.badge` | string \| `null` | Etiqueta comercial («Most Popular», «Luxury») | No | No |
| `service.features` | string[] | Lista de prestaciones del paquete | Sí (viene del catálogo) | No |
| `pet.name` | string | Nombre de la mascota | Sí — V L50 | No |
| `pet.breed` | string | Raza | No | No |
| `pet.age` | string (campo `type="number"`; no se valida) | Edad en años | No | No |
| `pet.size` | `'small'` \| `'medium'` \| `'large'` \| `'giant'` | Tamaño (`SizeChipGroup.jsx` L1-6) | Sí — V L51 | No |
| `pet.temperament` | `'calm'` \| `'nervous'` \| `'active'` \| `'reactive'` \| `''` | Temperamento (`PetCustomerInfo.jsx` L12-17) | No | Bajo |
| `pet.notes` | string (texto libre) | Alergias y necesidades especiales | No | **Sí** (información de salud) |
| `customer.name` | string | Nombre completo del cliente | Sí — V L53 | **Sí** (dato personal) |
| `customer.phone` | string, máx. 20 caracteres; 10 dígitos, u 11 si empieza por `1` | Teléfono de EE. UU. (V L11-25) | Sí — V L55-59 | **Sí** (dato personal) |
| `customer.email` | string con formato de correo (V L7) | Correo electrónico | Sí — V L61-65 | **Sí** (dato personal) |
| `location.address` | string | Dirección del domicilio | Sí — V L73 | **Sí** (domicilio) |
| `location.apt` | string | Departamento o suite | No | **Sí** (domicilio) |
| `location.zip` | string `^\d{5}(-\d{4})?$` | Código postal | Sí — V L74-78 | Medio |
| `schedule.date` | string | Fecha legible, p. ej. «Wednesday, September 2» (`DateLocation.jsx` L18-23) | Sí — G `hasSchedule` | No |
| `schedule.isoDate` | string `YYYY-MM-DD` | Fecha real, entre hoy y hoy + 90 días. **No figura en `EMPTY_BOOKING`**: se añade en `DateLocation.jsx` L51 | Sí — V L80-89 | No |
| `schedule.time` | string, uno de los valores de `TIME_SLOTS` | Franja horaria (`DateLocation.jsx` L11-16) | Sí — V L91 | No |
| `bookingId` | string `TK-NNNNN` \| `null` | Se genera en el navegador al confirmar (`BookingContext.jsx` L52) | Lo genera el sistema | Medio (identificador) |

**Atributos que no existen.** La reserva no tiene `status` (pendiente, confirmada, cancelada), fecha de creación, identificador del cliente ni staff asignado. Los estados de una cita (`in_progress`, `confirmed`, `on_the_way`, `completed`) solo aparecen en los datos ficticios del staff (`StaffDashboard.jsx` L50-55).

---

## 3. Diagrama de la entidad

El diagrama representa **objetos anidados dentro del estado de React**, no tablas de una base de datos. Las composiciones (`*--`) indican que cada subobjeto solo existe dentro de `Booking`.

```mermaid
classDiagram
  direction LR
  class Booking {
    +Service service
    +Pet pet
    +Customer customer
    +Location location
    +Schedule schedule
    +string bookingId
  }
  class Service {
    +string id
    +string name
    +string tagline
    +number price
    +string priceLabel
    +string duration
    +string durationShort
    +string badge
    +Array~string~ features
  }
  class Pet {
    +string name
    +string breed
    +string age
    +string size
    +string temperament
    +string notes
  }
  class Customer {
    +string name
    +string phone
    +string email
  }
  class Location {
    +string address
    +string apt
    +string zip
  }
  class Schedule {
    +string date
    +string isoDate
    +string time
  }
  Booking *-- Service : copia del catálogo
  Booking *-- Pet
  Booking *-- Customer
  Booking *-- Location
  Booking *-- Schedule
  note for Booking "Estado de React (BookingContext)\ncopiado en sessionStorage: tika-booking-draft"
```

Datos sensibles: `pet.notes`, `customer.*`, `location.address` y `location.apt`. `APPOINTMENTS` (`StaffDashboard.jsx`) **no aparece en el diagrama** porque no tiene ninguna relación con `Booking` en el código: una reserva confirmada nunca llega al portal del staff.

---

## 4. Matriz CRUD

**Roles:** el proyecto **no implementa usuarios, roles, inicio de sesión, tokens ni rutas protegidas**. Las únicas condiciones de acceso son las comprobaciones de paso (`hasService`, `hasPetAndCustomer`, `hasSchedule`), y solo controlan el **orden del formulario**, no quién accede.

### 4.A Estado actual

«Cualquiera» significa cualquier persona que abra la aplicación en su navegador.

| Dato | Crear | Leer | Actualizar | Eliminar |
|---|---|---|---|---|
| Borrador de reserva | Cualquiera · **IMPLEMENTADO** solo en el navegador | Solo la pestaña donde se creó (`sessionStorage`) | Cualquiera, con «Back» o el lápiz de `ReviewConfirm` · **IMPLEMENTADO** en local | No se elimina ningún registro: `resetBooking()` **descarta** el borrador local, y solo lo hace «Back to Home» (`Confirmation.jsx` L20-23) |
| Confirmación y `bookingId` | `confirmBooking()` · **SIMULADO** (ID aleatorio; no se envía nada) | Página `Confirmation` | No existe | No existe (no hay cancelación) |
| Precio / total | Se copia del catálogo en el navegador | Cualquiera | Sin control: se recupera de `sessionStorage` sin validarlo | — |
| Citas del staff (`APPOINTMENTS`) | No existe (datos fijos en el código) | **Cualquiera que abra `/#/staff`** · **SIMULADO** (datos ficticios) | «Complete Service» cambia el estado solo en memoria · **SIMULADO** | No existe |
| «Reschedule», llamar y chatear (staff) | — | — | Botones sin manejador (`StaffDashboard.jsx` L197-203, L249-251) | — |
| Catálogo `SERVICES` | Solo editando el código | Público | Solo editando el código | Solo editando el código |

### 4.B Propuesta futura con backend

Los roles **Cliente** (propietario de la reserva), **Staff** (groomer asignado a la cita) y **Administrador** son **PROPUESTOS**: no existen en el código.

La propuesta distingue entre **cancelar** y **eliminar**. Cancelar significa cambiar el estado a `cancelled`: el registro se conserva para el historial y la facturación. Eliminar significa borrar el registro de forma definitiva, y queda reservado para las políticas de retención de datos o para una solicitud del titular. **Hoy no existe ninguna de las dos operaciones.**

| Dato | Crear | Leer | Actualizar | Cancelar (cambio de estado) | Eliminar definitivamente |
|---|---|---|---|---|---|
| Reserva | Cliente · Admin | Cliente propietario · Staff asignado · Admin | Cliente propietario (antes de un plazo) · Admin | Cliente propietario · Admin | Nadie desde la aplicación; Admin según la política de retención |
| Contacto y domicilio (`customer.*`, `location.*`) | Cliente | Cliente propietario · Staff asignado, solo para su cita · Admin | Cliente propietario · Admin | — | Admin, a solicitud del titular |
| Notas de salud (`pet.notes`) | Cliente | Cliente propietario · Staff asignado · Admin | Cliente propietario; Staff asignado solo añade observaciones | — | Admin |
| Estado de la cita | Servidor, al confirmar | Cliente propietario · Staff asignado · Admin | Staff asignado (en camino, en curso, completada) · Admin | Cliente propietario · Admin | Nadie (historial) |
| Precio / total | Servidor (calculado a partir del catálogo) | Cliente propietario · Staff asignado · Admin | Admin (ajuste justificado) | — | Nadie |
| `bookingId` | Servidor | Cliente propietario · Staff asignado · Admin | Nadie | — | Nadie |
| Catálogo de servicios | Admin | Público | Admin | Admin (desactivar el servicio) | Admin, si no tiene reservas asociadas |
| Cuentas de staff | Admin | Admin; cada staff, su propio perfil | Admin | Admin (desactivar la cuenta) | Nadie (auditoría) |

---

## 5. Regla de seguridad indispensable

### 5.1 La regla

> **Los datos personales de una reserva solo deben ser accesibles para el cliente propietario, el personal autorizado que atiende la cita y los administradores correspondientes. Esta verificación debe hacerse en el servidor, para cada reserva concreta.**

### 5.2 Por qué es indispensable

TIKA trabaja con nombre, teléfono, correo y **domicilio** de los clientes, además de notas de salud de las mascotas. Al ser un servicio a domicilio, la dirección unida a la fecha y la hora de la cita revela cuándo habrá un desconocido en la casa del cliente y permite deducir horarios de ausencia. Es la combinación de datos con mayor impacto si se filtra. También obliga a cumplir las normas de privacidad aplicables al negocio.

### 5.3 Archivos relacionados

| Archivo | Líneas | Qué muestra |
|---|---|---|
| `src/App.jsx` | 35 | `/staff` se registra como una ruta más, sin condición de acceso. |
| `src/main.jsx` | 9-11 | `HashRouter`: basta con escribir `/#/staff` en el navegador para abrir el portal. |
| `src/pages/staff/StaffDashboard.jsx` | 11-48, 193, 210-211, 235, 242 | Muestra el teléfono, la dirección, las alergias y el temperamento de cada cita. |
| `src/components/layout/StaffTopBar.jsx` | 10-27 | Encabezado «Staff Portal» sin sesión ni usuario; «Exit to public site» es solo un enlace a `/`. |
| `src/context/BookingContext.jsx` | 8, 19-28, 35-41 | Guarda la reserva completa, con datos personales, en `sessionStorage` en texto plano y la recupera sin validarla. |
| `package.json` · `vite.config.js` | 10-11 · 6 | Publicación estática en GitHub Pages: no hay servidor propio donde aplicar controles. |

### 5.4 Protección actual

- **No hay protección real.** No existe ningún mecanismo de autenticación ni de autorización. Que ninguna página enlace a `/staff` no protege la ruta.
- **Hoy no se exponen datos reales.** Los datos de `APPOINTMENTS` son ficticios (la pantalla indica «Prototype data» en L93, con teléfonos `555`). Además, las reservas de los clientes nunca salen de su propio navegador.

### 5.5 Riesgos al incorporar datos reales

1. Si `/staff` se conecta a una fuente real sin cambiar la arquitectura, **cualquier visitante** vería los datos de contacto, domicilio y salud de todos los clientes del día.
2. Si se añade una protección **solo en React** (una contraseña en el código o una variable `isStaff`), esa protección quedaría dentro del JavaScript público y se podría saltar con las herramientas del navegador.
3. Si una API devolviera todas las reservas y el frontend las filtrara por usuario, los datos llegarían igualmente al navegador de quien no debe verlos (autorización por registro ausente o *IDOR*).

### 5.6 Implementación de la autorización desde un backend (PROPUESTO)

1. **Autenticación en el servidor**: sesión con *cookie* `HttpOnly`, `Secure` y `SameSite`, o un proveedor de identidad. El rol (`staff`, `admin`) se guarda en el servidor y nunca se acepta desde el cliente.
2. **Autorización por registro en cada endpoint**. Por ejemplo, `GET /bookings/:id` solo responde si `booking.customerId === user.id`, si `booking.assignedStaffId === user.id` o si el usuario es administrador. Si no, responde `403`.
3. **Datos mínimos**: el endpoint del staff (p. ej. `GET /staff/appointments?date=hoy`) devuelve solo las citas asignadas a ese staff y solo los campos necesarios para atenderlas.
4. **Ruta protegida en React** para `/staff`, que redirija a un inicio de sesión. Mejora la experiencia, pero **no sustituye** la verificación del servidor.
5. HTTPS obligatorio y registro de auditoría de los accesos a datos personales.

---

## 6. Duda técnica específica

### 6.1 Pregunta

> **¿Cómo podemos impedir que un usuario no autorizado acceda a los datos personales de las reservas desde el panel de staff, considerando que actualmente TIKA no cuenta con autenticación ni backend?**

### 6.2 Respuesta basada en el código

**Hallazgo principal: acceso indebido potencial al panel `/staff` por falta de control de acceso.**

- `App.jsx` L35 registra `<Route path="/staff" element={<StaffDashboard />} />` sin ninguna condición, y `main.jsx` L9 usa `HashRouter`, así que la ruta se abre escribiendo `/#/staff`.
- `StaffDashboard` muestra el nombre y el teléfono (L192-193), la dirección (L210-211), las alergias (L235) y el temperamento (L242) de cada cita.
- El proyecto está preparado para publicarse como sitio estático en GitHub Pages (`package.json` L10-11, `vite.config.js` L6). Una vez publicado, el portal es accesible desde Internet.
- **Riesgo confirmado:** la ruta no tiene control de acceso. **Exposición real: no**, porque los datos son ficticios. El riesgo se volverá real cuando el portal muestre reservas reales con la arquitectura actual.

**Respuesta concreta.** En la arquitectura actual **no se puede impedir** el acceso de forma segura. En una aplicación 100 % estática, todo el código y los datos que contiene se descargan en el navegador de cualquier visitante, así que cualquier protección escrita solo en React puede saltarse. La solución técnica tiene dos niveles:

1. **Mientras no haya backend:** no incluir nunca datos reales en `APPOINTMENTS` ni en el código. Mantener el panel con datos ficticios y señalizado como prototipo, como ocurre hoy. Si no se necesita en la versión publicada, excluir la ruta `/staff` del build público.
2. **Con backend (PROPUESTO):** retirar los datos del bundle y obtenerlos de un endpoint autenticado que aplique la regla de la sección 5. El servidor valida la sesión y el rol `staff`, devuelve solo las citas asignadas a ese usuario y responde `401`/`403` en cualquier otro caso. En React se añade una ruta protegida (`<RequireStaff>`) que redirige a `/staff/login` si no hay sesión, solo como apoyo a la experiencia de usuario.

### 6.3 Observaciones secundarias

| Observación | Evidencia | Recomendación |
|---|---|---|
| Datos personales en `sessionStorage` en texto plano que **no se limpian en todas las salidas**. | `BookingContext.jsx` L37. `resetBooking()` solo se llama desde «Back to Home» (`Confirmation.jsx` L20-23). La «X» (*Cancel booking*) de `BookingHeader.jsx` L28-34 y «Contact TIKA» (`Confirmation.jsx` L96) navegan sin limpiar el borrador. | Guardar en el navegador solo lo mínimo. Llamar a `resetBooking()` en todas las salidas del flujo. Añadir una política CSP para reducir el impacto de un posible XSS. |
| **Precio manipulable** desde el cliente. | `loadInitialState` (L19-28) hace `JSON.parse` del borrador sin validarlo. El total se muestra desde `service.price` (`DateLocation.jsx` L184, `ReviewConfirm.jsx` L97). | Que el servidor reciba solo `service.id` y calcule el precio con su propio catálogo. |
| **`bookingId` predecible y no único**. | `Math.floor(10000 + Math.random() * 89999)` (L52) solo genera 89 999 valores posibles, en el navegador y sin comprobar duplicados. | Generarlo en el servidor (UUID o secuencia) y no usarlo como prueba de propiedad. |
| **Validación solo en el cliente**. | Las comprobaciones de paso verifican que los campos estén rellenos, no su formato. La disponibilidad de horario solo depende del botón deshabilitado (`DateLocation.jsx` L133). | Repetir en el servidor todas las reglas de `validation.js` y la disponibilidad real. |

---

## 7. Conclusión

TIKA es hoy un prototipo de frontend: toda la lógica de reserva ocurre en el navegador y **no existe ningún control de seguridad efectivo**, algo esperable en esta fase. Las necesidades principales para la siguiente etapa son:

1. **Persistencia real**: un backend con base de datos donde `Booking` tenga identificador generado por el servidor, `status`, fecha de creación, cliente propietario y staff asignado, y que conecte las reservas con el portal del staff.
2. **Autenticación y autorización en el servidor**, empezando por `/staff`. Cada acceso a una reserva debe comprobar que el usuario es el propietario, el staff asignado o un administrador.
3. **Minimización de datos**: guardar en el navegador solo lo imprescindible, limpiarlo en todas las salidas del flujo y enviar al staff solo los campos que necesita para atender la cita.
4. **No confiar en el cliente**: el precio, el identificador, la disponibilidad y las validaciones deben resolverse en el servidor.
5. **Cancelación mediante cambio de estado** en lugar de borrado, con eliminación definitiva solo según una política de retención.

---

### Archivos examinados

`package.json` · `vite.config.js` · `tailwind.config.js` · `index.html` · `README.md` · `src/main.jsx` · `src/App.jsx` · `src/context/BookingContext.jsx` · `src/utils/validation.js` · `src/data/services.js` · `src/data/images.js` · `src/pages/booking/` (SelectService, PetCustomerInfo, DateLocation, ReviewConfirm, Confirmation) · `src/pages/staff/StaffDashboard.jsx` · `src/pages/public/` (Home, Services, HowItWorks, About, FAQ) · `src/components/layout/` (PublicLayout, TopNavBar, Footer, BookingHeader, StaffTopBar) · `src/components/ui/` (Button, FormField, SizeChipGroup, ServiceCard, ProgressSteps, FAQAccordion, Icon).

**Nota de revisión:** esta versión reemplaza al análisis anterior, que se hizo sobre un `src.zip` incompleto y sin `package.json`. Las referencias de línea corresponden al código actual del repositorio (commit `554ddce`).
