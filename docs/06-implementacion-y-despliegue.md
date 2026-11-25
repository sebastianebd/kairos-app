# Fase 6: Implementación y Despliegue a Producción

> **Versión:** 1.2 (Endurecida tras auditorías QA Ronda 1 `H-01..H-14` y Ronda 2 `N-01..N-04`)  
> **Estado:** 🟢 Aprobada y lista para ejecución paso a paso  
> **Basado en:** [02-diseno-y-arquitectura.md](./02-diseno-y-arquitectura.md) (`v1.6`), [03-seguridad.md](./03-seguridad.md) (`v1.4`), [04-codificacion.md](./04-codificacion.md) (`v1.2`), [05-pruebas-y-qa.md](./05-pruebas-y-qa.md) (`v1.2`), [auditoria-fase-06-despliegue.md](./reports/auditoria-fase-06-despliegue.md) y [auditoria-fase-06-despliegue-ronda-2.md](./reports/auditoria-fase-06-despliegue-ronda-2.md)  
> **Objetivo:** Guiar paso a paso el pase a producción de la PWA de Escuela Dominical (5ta ACyM) manteniendo costo **`$0 / mes`**, con seguridad verificada (RLS + `authenticated` revocado, SSL forzado, CSP *nonce*, HTTPS/`__Host-`, DNS autenticado, respaldos cifrados AES-256) y cierre del protocolo móvil `E2E-01..05`.

---

## 1. Arquitectura Productiva (`$0 / mes`) y Prerrequisitos

| Servicio | Plan | Rol en Producción |
| :--- | :---: | :--- |
| **GitHub** (`sebastianebd/proyecto-ed`) | Free *(Private)* | Repositorio fuente privado (`main`) conectado a Vercel para despliegue continuo. |
| **Vercel** | Hobby (`$0`) | Hosting Next.js 16 (App Router + Route Handlers + `proxy.ts` + *Fluid Compute* `maxDuration = 60`), HTTPS automático y Cron diario (`0 16 * * *` UTC). |
| **Supabase** | Free (`$0`) | PostgreSQL productivo vía **Transaction Pooler (puerto `6543`, `?sslmode=require`)** con RLS en las 17 tablas (`anon` y `authenticated` revocados) + bucket privado **`unit-pdfs`** (`25 MB`). |
| **Resend** | Free (`$0`) | Envío de correos OTP autenticados con `SPF`/`DKIM`/`DMARC` (hasta `100/día` y `3.000/mes`). |
| **Google AI Studio (Gemini)** | Free (`$0`) | Generación estructurada de resúmenes/preguntas (`gemini-3.5-flash` con fallback automático a `gemini-3.5-flash-lite`). |

### Checklist de Prerrequisitos
- [ ] Repositorio GitHub `sebastianebd/proyecto-ed` confirmado en visibilidad **Private** *(no exponer estructura, migraciones ni documentación interna en público)*.
- [ ] Rama `main` con `npm run lint` (`0` errores), `npm test` (`116/116`) y `npm run test:integration` (`46/46`) en verde.
- [ ] Acceso al panel DNS del dominio **`5acym.cl`** (para `SPF`, `DKIM`, `DMARC` y subdominio recomendado `ed.5acym.cl`).
- [ ] Datos reales del **Super Admin inicial** (RUT válido, nombre completo y correo real).
- [ ] Gestor de contraseñas disponible para guardar los secretos generados (ningún secreto real se guarda en Git ni en el historial de terminal).

---

## 2. Paso 1 — Sesión Segura de Terminal y Generación de Secretos

> [!CAUTION]
> **Higiene de secretos en Windows PowerShell (`H-01`):** Antes de pegar contraseñas, `DATABASE_URL` o `CRON_SECRET`, desactiva el guardado del historial de `PSReadLine` en la ventana actual para evitar que queden escritos en texto plano en `%APPDATA%\Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt`.

```powershell
# 0. Desactivar guardado persistente de historial en esta sesión PowerShell
Set-PSReadLineOption -HistorySaveStyle SaveNothing

# 1. OTP_PEPPER (64 caracteres hex = 256 bits)
node -e "console.log('OTP_PEPPER=' + require('crypto').randomBytes(32).toString('hex'))"

# 2. CRON_SECRET (64 caracteres hex = 256 bits)
node -e "console.log('CRON_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"

# 3. Par de llaves VAPID para Web Push (Android Chrome + iOS Safari standalone)
npx web-push generate-vapid-keys
```

> [!IMPORTANT]
> La aplicación entrega la clave pública VAPID al navegador **exclusivamente vía API autenticada** (`GET /api/push/subscribe`), por lo que **ninguna** variable de entorno lleva prefijo `NEXT_PUBLIC_`.

---

## 3. Paso 2 — Base de Datos y Storage Privado en Supabase

### 3.1. Crear Proyecto, Endurecer Auth/SSL y Obtener `DATABASE_URL`
1. Ingresa a [supabase.com](https://supabase.com) $\rightarrow$ **New Project**.
2. Configura:
   - **Name:** `proyecto-ed-prod`.
   - **Region:** `South America (São Paulo) — sa-east-1` *(menor latencia desde Chile)*.
   - **Database Password:** contraseña robusta de >= 24 caracteres *(usa letras y números para evitar problemas de URL-encoding con `@`, `#`, `?`, `%`)*.
3. **Endurecimiento inmediato en Supabase Dashboard (`H-03`, `H-04`):**
   - Ve a **Authentication $\rightarrow$ Sign In / Providers** y **deshabilita "Allow new users to sign up"** *(la app usa autenticación propia RUT+OTP; esto impide que terceros creen cuentas en `auth.users` con la `anon key` y obtengan un JWT `authenticated`)*.
   - Ve a **Database $\rightarrow$ Settings** y activa **Enforce SSL on incoming connections**.
4. Ve a **Connect** (botón superior) $\rightarrow$ **ORMs / Transaction Pooler** (puerto **`6543`**) y construye `DATABASE_URL` forzando TLS con **`?sslmode=require`**:
   - `postgresql://postgres.<project-ref>:<PASSWORD>@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?sslmode=require`
   - Esta URI es compatible con `postgres(DATABASE_URL, { prepare: false, max: 1 })` en `src/db/index.ts`.
5. Ve a **Project Settings $\rightarrow$ API** y copia:
   - **Project URL** $\rightarrow$ `SUPABASE_URL`
   - **`service_role` key** (secreta) $\rightarrow$ `SUPABASE_SERVICE_ROLE_KEY`
   - *(Guarda temporalmente la `anon` key solo para las pruebas de bloqueo de §3.4; **no** se configura en Vercel.)*

### 3.2. Crear Bucket Privado `unit-pdfs`
1. En Supabase, ve a **Storage $\rightarrow$ New bucket**:
   - **Name:** `unit-pdfs` *(exacto, coincide con `src/lib/storage-constants.ts`)*.
   - **Public bucket:** **OFF** *(obligatorio: bucket privado)*.
   - **File size limit:** `25 MB` (`26214400` bytes).
   - **Allowed MIME types:** `application/pdf`.
2. **No** agregues políticas públicas de lectura ni escritura: todo acceso pasa por Signed URLs generadas en servidor con `SUPABASE_SERVICE_ROLE_KEY`.

### 3.3. Ejecutar Migraciones, RLS y Seed Inicial (Sin Dejar Secretos en Historial)
En la misma sesión de PowerShell (con `HistorySaveStyle SaveNothing` activo), lee `DATABASE_URL` sin eco y ejecuta migraciones (`0000..0005` + `src/db/rls.sql`, que activa RLS en las 17 tablas y revoca privilegios a `anon` **y `authenticated`**) y el seed idempotente:

```powershell
# 1. Leer DATABASE_URL productiva (con ?sslmode=require) sin mostrarla ni guardarla en historial
$secDb = Read-Host "Pega DATABASE_URL de Supabase (?sslmode=require)" -AsSecureString
$env:DATABASE_URL = [Net.NetworkCredential]::new("", $secDb).Password
$secDb.Dispose()

# 2. Aplicar migraciones Drizzle + src/db/rls.sql (RLS + REVOKE anon, authenticated)
npx tsx src/db/migrate.ts

# 3. Sembrar Super Admin inicial y primera clase (idempotente)
$env:SEED_ADMIN_RUT = "12345670-K"
$env:SEED_ADMIN_NAME = "Nombre Apellido"
$env:SEED_ADMIN_EMAIL = "admin@5acym.cl"
$env:SEED_CLASS_NAME = "Primera Clase"
npx tsx src/db/seed.ts

# 4. Limpiar variables sensibles de memoria
Remove-Item Env:DATABASE_URL, Env:SEED_ADMIN_RUT, Env:SEED_ADMIN_NAME, Env:SEED_ADMIN_EMAIL, Env:SEED_CLASS_NAME
```

### 3.4. Verificación Obligatoria de RLS, Políticas y Bucket Privado (`H-03`, `H-11`)
En **Supabase $\rightarrow$ SQL Editor**, ejecuta ambas consultas:

```sql
-- 1. Debe devolver 0 filas (100% de las 17 tablas en public con RLS activo)
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = false;

-- 2. Debe devolver 0 filas (cero políticas permisivas en public)
SELECT tablename, policyname
FROM pg_policies
WHERE schemaname = 'public';
```

Adicionalmente, desde PowerShell usando **`curl.exe`** *(no el alias `curl` de `Invoke-WebRequest`)*, confirma que ni la API REST ni el bucket `unit-pdfs` permiten acceso anónimo:

```powershell
$secAnon = Read-Host "Pega SUPABASE_ANON_KEY (solo verificación)" -AsSecureString
$anonKey = [Net.NetworkCredential]::new("", $secAnon).Password
$secAnon.Dispose()

# 1. REST PostgREST con anon -> debe devolver 401/403 o [] (0 filas)
curl.exe -i "https://<project-ref>.supabase.co/rest/v1/users?select=*" -H "apikey: $anonKey"

# 2. Storage público sobre bucket privado unit-pdfs -> debe rechazar (400/403/404)
curl.exe -i "https://<project-ref>.supabase.co/storage/v1/object/public/unit-pdfs/test.pdf"

# 3. Listado de objetos en unit-pdfs con anon -> debe rechazar (400/403)
'{"prefix":""}' | curl.exe -i -X POST "https://<project-ref>.supabase.co/storage/v1/object/list/unit-pdfs" `
  -H "apikey: $anonKey" -H "Content-Type: application/json" --data-binary "@-"

Remove-Variable anonKey
```

---

## 4. Paso 3 — Correo OTP en Resend y DNS (`5acym.cl`)

1. Crea cuenta en [resend.com](https://resend.com) (Plan Free) $\rightarrow$ **Domains $\rightarrow$ Add Domain**.
2. **Elige el dominio de envío y mantén coherencia estricta con `EMAIL_FROM` (`H-06`):**
   - **Opción recomendada:** verificar el dominio raíz **`5acym.cl`** $\rightarrow$ usar `EMAIL_FROM="Escuela Dominical 5ta ACyM <iglesia@5acym.cl>"`.
   - **Opción alternativa (aislar reputación):** verificar el subdominio **`mail.5acym.cl`** $\rightarrow$ en ese caso `EMAIL_FROM` **debe** usar ese mismo subdominio (ej. `"Escuela Dominical 5ta ACyM <iglesia@mail.5acym.cl>"`); enviar desde `@5acym.cl` sin verificar `5acym.cl` será rechazado por Resend o fallará alineación DMARC.
3. En el panel DNS de **`5acym.cl`**, agrega los registros exactos que entrega Resend:
   - **DKIM (`TXT`):** registro `resend._domainkey` proporcionado por Resend.
   - **SPF (`TXT` / `MX`):** registro de envío indicado por Resend *(si ya existe un TXT `v=spf1 ...` en la raíz, **fusiona** el `include:` en el mismo registro en lugar de crear un segundo SPF)*.
   - **DMARC (`TXT`):** en `_dmarc.5acym.cl`:
     - Ejemplo: `v=DMARC1; p=quarantine; rua=mailto:dmarc@5acym.cl` *(o `p=none` la primera semana para validar entrega y luego subir a `p=quarantine`)*.
     - **Nota (`H-06`):** usa una casilla o alias técnico (ej. `dmarc@5acym.cl`) para `rua` en lugar de `iglesia@5acym.cl`, ya que los proveedores envían reportes XML diarios que ensucian la bandeja pastoral. Si no deseas recibir reportes XML, omite `rua=...`.
4. Haz clic en **Verify DNS Records** hasta ver el dominio en estado **Verified**.
5. Ve a **API Keys $\rightarrow$ Create API Key**:
   - **Permission:** `Sending access` restringido exclusivamente al dominio verificado.
   - Copia la clave $\rightarrow$ `RESEND_API_KEY`.

---

## 5. Paso 4 — API de Gemini (Google AI Studio)

1. Ingresa a [aistudio.google.com/apikey](https://aistudio.google.com/apikey) y crea una API key.
2. **Endurecimiento obligatorio (`H-08`):** abre la clave en **Google Cloud Console $\rightarrow$ APIs & Services $\rightarrow$ Credentials $\rightarrow$ API restrictions** y restringe la clave **únicamente a `Generative Language API`**, revisando los límites/cuotas del proyecto para evitar uso abusivo si la clave se filtrara.
3. Configura `GEMINI_MODEL=gemini-3.5-flash` *(ante saturación `503`/`504` o timeout de `25s`, `src/lib/gemini.ts` ejecuta backoff y fallback automático a `gemini-3.5-flash-lite`; si en el futuro Google renombra o depreca el modelo, basta actualizar `GEMINI_MODEL` en Vercel y ejecutar Redeploy)*.

---

## 6. Paso 5 — Despliegue en Vercel Hobby, Dominio y Cron Diario

### 6.1. Importar Proyecto, Fluid Compute y Protección de Previews (`H-05`, `H-07`)
1. Ingresa a [vercel.com](https://vercel.com) $\rightarrow$ **Add New $\rightarrow$ Project** $\rightarrow$ importa el repositorio privado `sebastianebd/proyecto-ed`.
2. Framework preset: **Next.js** (`Build Command: npm run build`, `Output Directory: .next`).
3. En **Project Settings $\rightarrow$ Functions**:
   - Verifica que **Fluid Compute** esté habilitado y el *Function Max Duration* permita **`60s`**.
   - Los 3 endpoints pesados ya exportan `export const maxDuration = 60;` en código (`process-pdf/route.ts`, `lessons/[id]/generate/route.ts` y `cron/daily/route.ts`) para cubrir PDFs de 25 MB, reintentos/fallback Gemini (`25s` timeout) y envío Push de los lunes.
4. En **Project Settings $\rightarrow$ Deployment Protection**:
   - Mantén **Vercel Authentication** activo para **Preview Deployments** *(así ninguna URL de preview queda expuesta públicamente ni indexable)*.

### 6.2. Variables de Entorno en Vercel (Production — 13 Variables) (`H-04`, `H-10`)

Carga las **13 variables** siguientes en **Project Settings $\rightarrow$ Environment Variables** (ámbito **Production**). Aunque `EMAIL_FROM`, `GEMINI_MODEL` y `VAPID_SUBJECT` tienen valores por defecto en código, definir las 13 explícitamente garantiza trazabilidad completa y evita descalces:

| # | Variable | Ejemplo / Valor | Notas |
| :---: | :--- | :--- | :--- |
| 1 | `DATABASE_URL` | `postgresql://postgres.<ref>:<pw>@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?sslmode=require` | Transaction Pooler Supabase (puerto `6543`) + TLS forzado. |
| 2 | `APP_URL` | `https://ed.5acym.cl` *(o URL `.vercel.app`)* | **Sin barra final `/`.** Debe coincidir exactamente con el dominio real (usado en `Origin`/CSRF y cookie `__Host-ed_session`). |
| 3 | `OTP_PEPPER` | `<64 hex generados en Paso 1>` | Secreto HMAC para OTP y rate limits. |
| 4 | `RESEND_API_KEY` | `re_...` | Clave solo envío de Resend. |
| 5 | `EMAIL_FROM` | `Escuela Dominical 5ta ACyM <iglesia@5acym.cl>` | Debe coincidir con el dominio verificado en Resend (`§4`). |
| 6 | `SUPABASE_URL` | `https://<project-ref>.supabase.co` | También inyectado en CSP `connect-src` por `src/proxy.ts`. |
| 7 | `SUPABASE_SERVICE_ROLE_KEY` | `eyJ...` | Solo servidor (Signed URLs bucket `unit-pdfs`). |
| 8 | `GEMINI_API_KEY` | `AIza...` | Restringida a *Generative Language API*. |
| 9 | `GEMINI_MODEL` | `gemini-3.5-flash` | Modelo principal de generación IA. |
| 10 | `VAPID_PUBLIC_KEY` | `<clave pública Paso 1>` | Web Push (entregada vía `/api/push/subscribe`). |
| 11 | `VAPID_PRIVATE_KEY` | `<clave privada Paso 1>` | Web Push (solo servidor). |
| 12 | `VAPID_SUBJECT` | `mailto:iglesia@5acym.cl` | Contacto VAPID. |
| 13 | `CRON_SECRET` | `<64 hex generados en Paso 1>` | Vercel envía `Authorization: Bearer <CRON_SECRET>` al invocar el Cron. |

> [!NOTE]
> - Confirma en Vercel que **ninguna** variable empieza con `NEXT_PUBLIC_`.
> - Las variables `SEED_ADMIN_*` solo se usan al ejecutar `src/db/seed.ts` manualmente en §3.3; **no** se cargan en Vercel.

### 6.3. Dominio Personalizado Canónico (`ed.5acym.cl`) (`H-07`)
1. En Vercel $\rightarrow$ **Project Settings $\rightarrow$ Domains**, agrega `ed.5acym.cl`.
2. Crea el registro `CNAME` en el DNS de `5acym.cl` apuntando a `cname.vercel-dns.com`.
3. Espera el certificado TLS automático y confirma que `APP_URL` en Vercel sea exactamente `https://ed.5acym.cl` (sin `/` al final). Si cambiaste `APP_URL`, dispara un **Redeploy**.
4. **Dominio canónico único:** en **Domains**, redirige el subdominio `.vercel.app` (o cualquier dominio secundario) hacia `ed.5acym.cl` (`308 Permanent Redirect`), o comparte únicamente `https://ed.5acym.cl`. Si un usuario intenta operar desde `.vercel.app` mientras `APP_URL=https://ed.5acym.cl`, `checkOrigin()` en `src/lib/security.ts` bloqueará todas las mutaciones con `403 Origen no permitido`.

### 6.4. Verificar Cron Diario (`vercel.json`)
- El archivo [vercel.json](../vercel.json) declara `path: "/api/cron/daily"`, `schedule: "0 16 * * *"` (`16:00 UTC` = `12:00 CLT` invierno / `13:00 CLST` verano en Chile).
- En Vercel $\rightarrow$ **Project Settings $\rightarrow$ Cron Jobs**, confirma que aparece listado y activo.
- Todos los días ejecuta `SELECT 1` (evita la pausa automática de Supabase Free tras 7 días de inactividad) + limpieza de `otp_codes`/`rate_limits`/sesiones vencidas o revocadas (>7 días), y los lunes envía máximo 1 notificación Web Push agrupada por apoderado hacia `/lecciones`.

---

## 7. Paso 6 — Validación Post-Despliegue (Smoke HTTP, Primer Acceso y E2E Móvil)

### 7.1. Smoke Test HTTP y Seguridad (`curl.exe` en PowerShell) (`H-01`, `H-09`, `H-11`)

> [!WARNING]
> **Cuidado al probar `/api/cron/daily` en día lunes (`H-09`):** si ejecutas la prueba del Cron manualmente un **lunes** cuando ya existan unidades `ACTIVE` con lecciones desbloqueadas ese día y padres suscritos a Push, se dispararán notificaciones Push reales y se marcará `push_sent = true`. Haz esta prueba antes de invitar a los padres o en un día distinto a lunes.

```powershell
# Asegurar que esta sesión no guarde historial
Set-PSReadLineOption -HistorySaveStyle SaveNothing
$APP = "https://ed.5acym.cl"

# 1. robots.txt -> debe devolver Disallow: /
curl.exe -i "$APP/robots.txt"

# 2. Headers de seguridad en /login -> CSP con nonce (sin 'unsafe-inline' en script-src),
#    Strict-Transport-Security, X-Frame-Options: DENY, nosniff, Referrer-Policy, Permissions-Policy, X-Robots-Tag
curl.exe -I "$APP/login"

# 3. Auth cerrada -> GET /api/auth/me sin cookie debe responder 401
curl.exe -i "$APP/api/auth/me"

# 4. Anti-CSRF (Origin) -> POST mutación sin header Origin debe responder 403
'{"rut":"12345670-K"}' | curl.exe -i -X POST "$APP/api/auth/request-otp" -H "Content-Type: application/json" --data-binary "@-"

# 5. Cron sin secreto -> debe responder 401
curl.exe -i "$APP/api/cron/daily"

# 6. Cron con CRON_SECRET leído sin eco -> debe responder 200 con keepAlive: true
$secCron = Read-Host "Pega CRON_SECRET" -AsSecureString
$cronSecret = [Net.NetworkCredential]::new("", $secCron).Password
$secCron.Dispose()
curl.exe -i "$APP/api/cron/daily" -H "Authorization: Bearer $cronSecret"
Remove-Variable cronSecret
```

Verifica además en **Vercel $\rightarrow$ Environment Variables** que **cero** variables comiencen con `NEXT_PUBLIC_`.

### 7.2. Primer Login del Super Admin y Entregabilidad OTP (`H-13`)
1. Abre `https://ed.5acym.cl/login` e ingresa el RUT del **Super Admin** creado con `seed.ts`.
2. Confirma que el correo OTP llega en pocos segundos a la **bandeja principal** (no Spam) desde el `EMAIL_FROM` configurado; inspecciona *"Mostrar original"* en el cliente de correo para confirmar `SPF: PASS`, `DKIM: PASS` y `DMARC: PASS`.
3. Ingresa el código de 6 dígitos y confirma que:
   - Redirige directo a `/admin` *(sin pasar por `/onboarding`, porque `seed.ts` crea al Super Admin en `ACTIVE`)*.
   - En DevTools $\rightarrow$ `Application -> Cookies`, existe la cookie **`__Host-ed_session`** con los flags **`HttpOnly`**, **`Secure`**, **`SameSite=Lax`** y `Path=/`.

### 7.3. Cierre del Protocolo Manual Móvil (`docs/05-pruebas-y-qa.md §4`)
Con la app ya en **HTTPS real**, ejecuta y marca las 5 pruebas en celulares reales:
- [ ] **`E2E-01` (Android Chrome):** instalar PWA, login con pegado de RUT + OTP por correo real, cambiar modos en cuenta multi-rol y recibir Push abriendo `/lecciones`.
- [ ] **`E2E-02` (iPhone Safari):** validar Onboarding en Safari sin instalar (sin bloqueo ni error JS) y luego instalada (`standalone`) con Push activo en `/perfil`.
- [ ] **`E2E-03` (Descarga PDF en iOS *standalone*):** descargar PDF de una unidad en `/profesor/lecciones` sin quedar atrapado sin navegación.
- [ ] **`E2E-04` (DevTools + SW Post-Logout):** confirmar `Cache Storage` (`ed-static-v4`) solo con estáticos, cero `/api/*` y cero `?_rsc=` tras hacer `Logout`.
- [ ] **`E2E-05` (UI/UX Táctil `375px` + Desktop):** verificar Login, Asistencia/Calendario/Historial, Ficha Interna (`BottomSheetModal`), Lecciones de Padres y flujo Admin PDF/IA (`N` lecciones + `Clase libre`).

Al completar `E2E-01..05` en verde, actualiza **Hito 6** en [docs/04-codificacion.md](./04-codificacion.md) y el encabezado de [docs/05-pruebas-y-qa.md](./05-pruebas-y-qa.md) a ✅.

---

## 8. Operación, Respaldos Cifrados, Migraciones Futuras y Rollback

### 8.1. Respaldos Cifrados de Base de Datos (Plan Free — IPv4 Compatible) (`H-01`, `H-02`)
Supabase Free no incluye *Point-in-Time Recovery (PITR)*. Como la BD contiene datos personales y sensibles de menores (`students.special_care`, asistencias, RUTs), **todo respaldo local debe generarse vía Session Pooler (IPv4, puerto `5432`) y cifrarse con AES-256**, borrando inmediatamente el `.dump` sin cifrar y almacenándolo fuera de Git y de carpetas sincronizadas sin cifrado:

```powershell
# 0. Desactivar historial en la sesión
Set-PSReadLineOption -HistorySaveStyle SaveNothing

# 1. Leer contraseña de BD sin eco (se pasa por env PGPASSWORD, nunca en argumentos CLI)
$secPg = Read-Host "Contraseña PostgreSQL Supabase" -AsSecureString
$env:PGPASSWORD = [Net.NetworkCredential]::new("", $secPg).Password
$secPg.Dispose()
$env:PGSSLMODE = "require"

$fecha = Get-Date -Format "yyyy-MM-dd"
$rawDump = "C:\Backups\ed_prod_$fecha.dump"
$encDump = "$rawDump.gpg"

# 2. Dump lógico vía Session Pooler (puerto 5432, compatible con redes IPv4 en Chile) con TLS forzado vía PGSSLMODE
pg_dump --host="aws-0-sa-east-1.pooler.supabase.com" --port=5432 `
  --username="postgres.<project-ref>" --dbname="postgres" `
  --format=custom --no-owner --no-acl `
  --file="$rawDump"

# 3. Cifrar el dump con AES-256 (solicitará frase de paso fuerte) y eliminar el archivo sin cifrar
#    Alternativa si usas 7-Zip: 7z a -t7z -p -mhe=on "C:\Backups\ed_prod_$fecha.7z" "$rawDump"
gpg --symmetric --cipher-algo AES256 --output "$encDump" "$rawDump"
if ($LASTEXITCODE -eq 0 -and (Test-Path $encDump)) {
  Remove-Item -Force "$rawDump"
}

Remove-Item Env:PGPASSWORD, Env:PGSSLMODE
```

- **Frecuencia recomendada:** mensual y **obligatoriamente antes de cada migración de esquema**.
- **Retención:** conservar los últimos 3 respaldos cifrados en disco con BitLocker o respaldo cifrado del administrador de la iglesia.

### 8.2. Procedimiento para Futuras Migraciones y Rollback (`H-12`)
> [!IMPORTANT]
> `npm run build` en Vercel **no ejecuta migraciones de base de datos automáticamente**.

Cuando un cambio futuro en `main` incluya nuevas migraciones en `drizzle/`:
1. Ejecuta un respaldo cifrado (§8.1).
2. Aplica las migraciones contra producción usando `npx tsx src/db/migrate.ts` (siguiendo el procedimiento seguro de §3.3).
3. Recién entonces haz `git push origin main` (o dispara el Deploy en Vercel).

**Rollback instantáneo:**
- **Aplicación (Vercel):** en **Deployments**, elige el despliegue anterior estable $\rightarrow$ menú `...` $\rightarrow$ **Instant Rollback** (< 10 segundos).
- **Base de datos:** si la migración fue aditiva (nuevas columnas/tablas), el rollback en Vercel no requiere tocar la BD; si hubo un cambio destructivo, descifra y restaura el `.dump` previo con `pg_restore`.

### 8.3. Monitoreo de Cuotas Free Tier (`$0`) y Matriz de Rotación de Secretos (`H-12`)
- **Supabase:** `500 MB` BD / `1 GB` Storage (`unit-pdfs`). Revisar mensualmente en **Project Settings $\rightarrow$ Usage**.
- **Resend:** `100` correos OTP/día y `3.000/mes` (con sesiones de 30 días y rate limit `5 OTP/15m`, el consumo esperado es muy inferior al límite).
- **Vercel Hobby:** `1` ejecución de Cron diaria (`/api/cron/daily`).

| Secreto rotado | Procedimiento | Impacto operativo |
| :--- | :--- | :--- |
| `OTP_PEPPER` | Generar nuevo valor (Paso 1) $\rightarrow$ actualizar en Vercel $\rightarrow$ Redeploy. | Invalida solo OTPs emitidos en los últimos 10 min; sesiones activas de 30 días no se interrumpen. |
| `CRON_SECRET` | Generar nuevo valor $\rightarrow$ actualizar en Vercel $\rightarrow$ Redeploy. | Sin impacto para usuarios; Vercel usa automáticamente el nuevo valor en la siguiente ejecución del Cron. |
| `RESEND_API_KEY` / `GEMINI_API_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Crear nueva clave en proveedor $\rightarrow$ actualizar en Vercel $\rightarrow$ Redeploy $\rightarrow$ revocar clave anterior. | Cero downtime si se revoca la clave vieja después del Redeploy. |
| `DATABASE_URL` (contraseña BD) | Cambiar password en Supabase $\rightarrow$ actualizar `DATABASE_URL` (con `?sslmode=require`) en Vercel $\rightarrow$ Redeploy inmediato. | Breve interrupción (segundos) entre el cambio de contraseña y el Redeploy. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Generar nuevo par con `npx web-push generate-vapid-keys` $\rightarrow$ actualizar ambas en Vercel $\rightarrow$ Redeploy $\rightarrow$ ejecutar `DELETE FROM push_subscriptions;` en Supabase SQL Editor. | **Alto impacto en Push:** invalida todas las suscripciones existentes (`src/lib/push.ts` solo auto-limpia `404`/`410`, no `401`/`403`, por lo que vaciar `push_subscriptions` evita reintentos fallidos los lunes); los padres deberán volver a activar notificaciones en `/perfil`. Rotar solo en caso de compromiso real. |
