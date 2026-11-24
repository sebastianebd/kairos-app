# Resumen de Avances 01 — Proyecto ED (Escuela Dominical 5ta ACyM)

> **Fecha de corte:** 24 de noviembre de 2026  
> **Estado técnico:** Compilación TypeScript (`tsc --noEmit`) en verde; suite unitaria (`115/115`) e integración (`44/44`) validadas tras la implementación multi-rol.

---

## 1. Arquitectura Multi-Rol (7 Combinaciones — 7 Fases Completas)

Se migró el sistema de un rol único por usuario (`users.role`) a un modelo **multi-rol** (`users.roles: Role[]`) que soporta las 7 combinaciones válidas de `SUPER_ADMIN`, `TEACHER` y `PARENT`.

- **Base de datos y migración `0005`:**
  - Actualizado `src/db/schema.ts` (`users.roles` con `CHECK` de 1 a 3 roles únicos válidos, preservando las 17 tablas y `rls.sql`).
  - Creada migración `drizzle/0005_multi_role_users.sql` con *backfill* seguro de asignaciones existentes y aplicada en `ed_dev` y `ed_test`.
- **Seguridad, RBAC y APIs:**
  - Extraídos helpers client-safe en `src/lib/roles.ts` (evitando fugas de `node:crypto`/`next/server` al bundle de cliente), `src/lib/db-roles.ts` y `src/lib/role-labels.ts`.
  - Actualizados todos los Route Handlers de `/api/admin/*` (incluyendo guardrails transaccionales `403`/`409` en `src/app/api/admin/users/[id]/route.ts`), `/api/teacher/*` (`?scope=all|assigned`), `/api/parent/*` y `/api/auth/*`.
  - Corregido el guardado y refresco de roles propios en `src/components/admin/UsersManager.tsx` (`cache: "no-store"` + `router.refresh()`).
- **Navegación y Supervisión Admin:**
  - Selector de modo activo en `src/components/layout/AppHeader.tsx` para usuarios con 2–3 roles.
  - Nueva ruta dedicada de apoderado `src/app/(parent)/lecciones/page.tsx` y sección `/admin/supervision/*` con `src/components/admin/AdminSupervisionNav.tsx`.
  - Actualizada la documentación oficial (`docs/01` a `docs/05`) y verificado con **115/115 tests unitarios** y **44/44 tests de integración** (`hito0`..`hito6`).

---

## 2. Pulido de Vistas de Padres / Apoderados

- **Detalle de lección (`src/components/lessons/LessonDetailView.tsx`):**
  - Eliminada la línea `"Vista el ..."`.
  - Si el apoderado tiene **1 solo hijo**, se oculta el nombre en el bloque verde de estado; con **2 o más hijos**, se muestra cada alumno.
  - Unificado el layout de bloques **Completada** y **Pendiente** con la misma altura base (`min-h-10`), alineación exacta de las letras finales (`Completada` / `Pendiente`), ícono de reloj en `Pendiente`, y acordeón desplegable (`ChevronDown`) en `Completada` para revelar `Por [Apoderado] · fecha` bajo demanda.
- **Tarjetas de lecciones (`src/components/lessons/LessonCard.tsx`):**
  - Badge simplificado a **"Completada"** (sin mostrar quién la completó en la lista).
  - Eliminado el texto `"Se desbloquea el lunes ..."` en lecciones bloqueadas manteniendo la altura uniforme de las tarjetas.
- **Modal de confirmación (`src/components/lessons/CompleteModal.tsx`):**
  - Textos simplificados a **"Completado"** tanto en el estado de hijos ya completados como en el botón de confirmación.

---

## 3. Rediseño Integral de Asistencia Docente + Revisión `/critique`

Se rediseñó `src/components/teacher/TeacherAttendanceView.tsx`, se validó mediante panel multi-agente **`/critique`** (3 jueces independientes: UX, Arquitectura UI y Calidad de Código — puntaje base `7.2/10`) y se aplicaron **todas** las mejoras consensuadas:

- **Toma de lista (*mobile-first* + desktop híbrido):**
  - Eliminados los botones rápidos de domingos anteriores y el texto `"(dd-mm-aaaa)"` del label `Domingo`.
  - Tarjetas de 2 filas en móvil (`<640px`) para evitar solapamiento entre nombre y botones `Presente` / `Ausente`, compactándose automáticamente en 1 sola fila en `sm:` (`>=640px`).
  - Cabecera estable sin saltos ni truncamiento en 320–375px: `"X alumnos · Y/X"` (`tabular-nums`) junto a **"Todos presentes"** (`min-h-11`), que **no sobrescribe ausentes ya marcados** mientras existan pendientes.
  - Botón de observación alineado verticalmente (`items-center`, `44×44px`) con indicador visual si hay nota colapsada, e input con `text-base sm:text-xs` para evitar auto-zoom en iOS Safari.
  - Corregidos *stale closures* en `setDrafts`, token `bg-muted-bg` → `bg-locked-bg`, atributos ARIA (`role="group"`, `aria-pressed`, `role="tablist"`), resaltado + scroll automático al primer alumno faltante al guardar, y confirmación de cambios sin guardar usando `src/components/ui/ConfirmDialog.tsx` en lugar de `window.confirm`.
  - Botones **Lista** e **Historial** con ancho igual (`grid-cols-2`) y transición instantánea sin pestañeo de *skeletons* mediante caché en memoria (`loadedRef`).
- **Historial → Por domingo:**
  - Eliminado el texto `"Solo lectura · plazo ..."`.
  - Al tocar un domingo se abre `src/components/ui/BottomSheetModal.tsx` mostrando los alumnos de esa fecha con su estado (**Presente** / **Ausente**) y observaciones, sin sacar al profesor de la pestaña Historial.
- **Historial → Por alumno (`src/components/teacher/StudentAttendanceCalendar.tsx`):**
  - Nuevo calendario mensual ACyM con celdas amplias que muestran **tick verde** (`Presente`) o **cruz roja** (`Ausente`), punto naranjo cuando existe observación (desplegable al tocar), resumen mensual y navegación entre meses con flecha siguiente deshabilitada en el mes en curso.

---

## 4. Selector de Fecha Unificado (`DatePicker` ACyM)

- Creado `src/components/ui/DatePicker.tsx` con paleta ACyM, formato chileno `dd-mm-aaaa`, zona horaria `America/Santiago`, modo `sundaysOnly`, selector rápido de mes/año (saltos `±5 años`), modal centrado en móvil (`z-[55]`) y *popover* inteligente en desktop.
- Reemplazados los **7 `<input type="date">` nativos** en toda la aplicación (`0` restantes):
  - `src/components/teacher/TeacherAttendanceView.tsx`
  - `src/components/admin/TeacherScheduleTab.tsx`
  - `src/components/admin/StudentFormModal.tsx`
  - `src/components/admin/AuditLogsViewer.tsx`

---

## 5. Vistas de Alumnos y Lecciones del Profesor

- **Alumnos y Ficha Interna (`src/components/teacher/TeacherStudentsView.tsx`):**
  - Reemplazado el overlay manual (que quedaba cortado detrás del `BottomNav` y sin animación) por `src/components/ui/BottomSheetModal.tsx` con animación suave y visualización completa de la ficha.
- **Lecciones y PDF (`src/components/teacher/TeacherLessonsView.tsx`):**
  - Reorganizadas las tarjetas de lecciones y domingos especiales: encabezado con `Lección N` + badge a la izquierda y fecha a la derecha; título y pasaje bíblico a ancho completo; botones **Contenido** y **Seguimiento** debajo en grilla equitativa.
  - Unidades con estado **Finalizada** colapsadas por defecto con botón desplegable (**"Ver N lecciones"** / **"Ocultar lecciones"**).

---

## 6. Rediseño Moderno del Login + Identidad Visual ACyM

- **Login moderno y animado (`src/app/(auth)/login/page.tsx`, `src/components/auth/LoginForm.tsx`, `src/app/globals.css`):**
  - Fondo atmosférico cálido con textura de puntos y halos flotantes (`prefers-reduced-motion` soportado, 100% CSS CSP-safe).
  - Animaciones de entrada escalonadas, indicador de progreso de 2 pasos (RUT → OTP), micro-sacudida ante errores y estado breve de bienvenida (**"¡Bienvenido!"**) al verificar el código.
  - Copy limpio (**"Ingresa con tu RUT"**), espacio fijo reservado para alertas (sin empujar el botón `"Enviar código"`) y mensajes específicos: **"Por favor ingresa un RUT"** y **"RUT inválido"**.
- **Logo oficial de la Alianza Cristiana y Misionera:**
  - Integrado `public/icons/logo-acym.png` en el **Login** y en el **Header** (`src/components/layout/AppHeader.tsx`).
  - Regenerados los íconos PWA (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) con fondo blanco y margen seguro, y actualizado el caché estático en `public/sw.js` (`ed-static-v4`).

---

## 7. Exploración de Nombre (Marca General)

Se evaluaron nombres reutilizables para cualquier iglesia (sin atar el producto a *5ta ACyM*), destacando como **Top 3**:
1. **Senda** *(equilibrio profesional y cálido — Prov. 22:6)*
2. **Semilla** *(intuitivo para Escuela Dominical e Iglesia–Casa)*
3. **Domini** *(corto, distintivo y orientado a producto/app)*

---

## 8. Próximos Pasos Sugeridos

- [ ] Revisar visualmente los cambios recientes en móvil y desktop (Login, Asistencia, Historial calendario, Lecciones y Ficha Interna).
- [ ] Ejecutar una corrida final de `npm test` y `npm run test:integration` antes de hacer commit.
- [ ] Definir el nombre final de la app (si se desea actualizar `manifest.webmanifest`, `layout.tsx` y encabezados).
