# Auditoría técnica de Keepers y plan hacia Google Play

Fecha: 12 dic 2026 · Rama: `claude/gracious-cerf-t4xy6u` · Base: `5036fe3`

## Resumen ejecutivo

La app **compila y empaqueta**: el bundle JS de Android (Hermes, 4,3 MB) se genera sin errores
con `expo export`. Sin embargo **no está lista para producción**. El problema más grave no está en
el código de la app: **la clave privada de la cuenta de servicio Admin SDK de Firebase está publicada
en el historial de un repositorio público**. Con esa clave cualquiera tiene control total de la base
de datos, Storage y Auth.

Además, toda la lógica de dinero (saldo, comisiones, recargas), las aprobaciones y el envío de
notificaciones se ejecutan en el cliente. Las reglas de Firebase no están en el repo. Por cómo está
escrito el cliente, las reglas desplegadas tienen que ser permisivas, y eso permite que un usuario
se haga admin, se suba el saldo o lea los chats, la ubicación GPS y la cédula de otros usuarios.

| Área | Estado inicial | Después de esta rama |
|---|---|---|
| Bundle Android (`expo export`) | ✅ compila | ✅ compila |
| TypeScript (`tsc --noEmit`) | ❌ 3 errores | ✅ 0 errores |
| ESLint (`expo lint`) | ❌ 6 errores, 25 avisos | ✅ 0 errores, 25 avisos |
| Reglas Firebase versionadas | ❌ no existen | ✅ propuestas + 45 pruebas en emulador (Firestore y Storage, 45/45) |
| Pruebas automáticas | ❌ ninguna | 🟡 solo reglas de Firestore |
| CI | ❌ no hay | ✅ GitHub Actions (typecheck + lint + reglas) |
| Secretos en el repo | ❌ clave Admin SDK en el historial | ❌ **requiere acción tuya (ver C1)** |

Limitaciones de esta auditoría: no tuve acceso a la consola de Firebase, Google Cloud ni a expo.dev.
Por eso no pude ver las reglas desplegadas ni generar un APK nativo con EAS, y no probé la app en un
dispositivo. Los hallazgos sobre las reglas actuales se infieren del código del cliente.
`expo-doctor` no pudo hacer 2 de sus 20 comprobaciones porque requieren red hacia expo.dev.

---

## 1. Hallazgos críticos (seguridad y dinero)

### C1 · Clave Admin SDK expuesta en un repositorio público 🔴
- Archivo `keepersapp-6b982-firebase-adminsdk-fbsvc-da076c3c1b.json`, introducido en el commit
  `bb2cf9d` (28 may 2026) y borrado en `ee97559`. Ese commit **sigue en el historial de `main`** y el
  repo `johnmaxi/keppers-front` es **público**.
- Cuenta: `firebase-adminsdk-fbsvc@keepersapp-6b982.iam.gserviceaccount.com`,
  `private_key_id` que empieza por `da076c3c1b`.
- Impacto: acceso administrativo total que ignora las reglas de seguridad. Permite leer cédulas,
  datos bancarios y teléfonos, modificar saldos, borrar la base de datos y crear usuarios.
- **Acción inmediata (hoy):**
  1. Google Cloud Console → IAM → Cuentas de servicio → `firebase-adminsdk-fbsvc` → Claves →
     **eliminar la clave `da076c3c1b…`**. Borrar el archivo del historial **no basta**: hay que
     considerarla comprometida.
  2. Revisar los Cloud Audit Logs del proyecto desde el 28 may 2026 para detectar accesos
     sospechosos.
  3. Si necesitas una clave para scripts locales, crea una nueva y guárdala fuera del repo. El
     `.gitignore` ya la bloquea.
  4. Opcional: pasar el repo a privado. Reescribir el historial (`git filter-repo`) es higiene, no
     remedio.

### C2 · Reglas de Firestore y Storage sin versionar y, por diseño, permisivas 🔴
El cliente hace estas escrituras, así que las reglas actuales tienen que permitirlas:
- `users/{uid}`: el propio usuario crea su documento con `role` y `registrationStatus` →
  **cualquiera puede registrarse como `admin`** o como portero ya aprobado.
- `walletService.descontarComision` escribe `saldo` en el documento propio → **cualquiera puede
  ponerse el saldo que quiera**.
- Los porteros escriben en servicios ajenos (ofertas) → cualquier usuario puede cambiar el
  `status`, el `total` o el `confirmedGkId` de cualquier servicio.
- `chats/*` y `gpsTracking/*` no tienen control de participantes → cualquier usuario autenticado
  puede leer los chats y la **ubicación en vivo** de otros.

**Hecho en esta rama:** `firestore.rules`, `storage.rules`, `firestore.indexes.json` y
`firebase.json`. Las reglas son compatibles con los flujos actuales de la app y cierran lo anterior.
Las validan 30 pruebas en `tests/rules/firestore.rules.test.mjs` (`npm run test:rules`).
Cómo desplegarlas:
```bash
npx firebase login
npx firebase use keepersapp-6b982
npx firebase deploy --only firestore:rules,firestore:indexes,storage
```
Antes de desplegar: exporta las reglas actuales desde la consola como respaldo y prueba la app en
un build de *preview*. La primera vez que despliegues `storage.rules`, Firebase pedirá permiso para
que Storage consulte Firestore, porque las reglas usan `firestore.get` para identificar al admin.

### C3 · Lógica de dinero en el cliente y sin transacciones 🔴
- `aprobarRecarga` y `descontarComision` hacen lectura → cálculo → escritura sin `runTransaction`.
  Dos operaciones simultáneas se pisan y se pierde dinero.
- El portero puede **evitar la comisión**: solo se cobra si él mismo pulsa "Recibí el pago". Al
  cancelar, el mensaje dice "se aplicó la penalidad del 15%", pero **nunca se descuenta nada**
  (`app/goalkeeper/dashboard.tsx`, `cancelService`).
- El saldo se recalcula y se escribe desde el teléfono. Aun con las nuevas reglas (que solo permiten
  bajarlo), la fuente de verdad debe ser el servidor.
- **Solución:** Cloud Functions (callable o triggers) para aceptar oferta, completar servicio,
  cobrar comisión o penalidad y aprobar recargas, todo dentro de transacciones. Después, quitar al
  cliente el permiso de escribir `saldo` y `walletMovements`.

### C4 · Notificaciones push enviadas desde el cliente 🔴
`notificationService.sendPush` hace un POST a `exp.host` desde el teléfono y lee el `pushToken` de
otros usuarios. Cualquier usuario puede mandar **notificaciones arbitrarias a cualquier otro**
(phishing con la marca Keepers). Tampoco se puede activar la "seguridad mejorada de push" de Expo
sin exponer el token de acceso.
**Solución:** enviar las push desde Cloud Functions (triggers sobre `services`, `recargas` y
`users`) con un token de acceso de Expo guardado en Secret Manager.

### C5 · Datos personales sensibles legibles por todos los usuarios 🔴
`users/{uid}` contiene `cedula`, `banco`, `numCuenta`, `telefono` y `cedulaURL`, y cualquier usuario
autenticado puede leerlo. Además, las URL de Storage con `token=` son públicas para quien las tenga.
Esto choca con la Ley 1581 de 2012 (Habeas Data) y con el formulario de Seguridad de datos de
Google Play.
**Solución:** mover esos campos a `users/{uid}/private/datos` (legible solo por el dueño y el admin),
crear un perfil público mínimo y servir la cédula al admin mediante URL firmada desde una Function.

---

## 2. Bugs y riesgos de crash

| # | Severidad | Hallazgo | Estado |
|---|---|---|---|
| A1 | Alta | El `projectId` usado para el token push estaba fijo en el código (`309577c9…`), distinto del de `app.json` (`108de958…`). Los tokens se generaban para otro proyecto de Expo y las push fallaban o dependían de credenciales FCM ajenas. | ✅ Corregido (`store/appStore.ts`) |
| A2 | Alta | `startListening()` cancelaba **todos** los listeners, incluidos `onAuthStateChanged` y el del perfil. Después del primer login, el saldo y la aprobación dejaban de actualizarse en vivo, el cierre o la expiración de sesión no se detectaban y los chats abiertos dejaban de recibir mensajes. | ✅ Corregido: listeners separados por tipo |
| A3 | Alta | Las ofertas se guardan en un array dentro del servicio mediante lectura → modificación → escritura. Si dos porteros ofertan a la vez, una oferta se pierde. La aceptación tampoco es atómica. | ⏳ Plan F1: subcolección `services/{id}/offers` o `runTransaction` |
| A4 | Alta | Al ofertar se enviaban **dos** push (desde el store y desde la pantalla). `startService` hacía un `fetch` con `to: ""`. `sendOffer` no esperaba la escritura y mostraba "✅ Oferta enviada" aunque fallara. | ✅ Corregido |
| A5 | Alta | Las calificaciones nunca actualizan `rating` ni `reviews` del usuario, así que todos muestran ⭐5 para siempre. `rating/index.tsx` no espera la escritura. | ✅ Promedio real con agregación `average/count` de Firestore (`services/ratingService.ts`); la pantalla espera la escritura; reglas: 1–5, una vez, solo si está completado |
| A6 | Alta | La pestaña **Explorar** muestra 5 porteros **ficticios** (`GKS` en `components/constants.ts`) con calificaciones inventadas y ciudades donde no operan (Bogotá, Cali…). Es engañoso para el usuario y un riesgo de rechazo por la política de comportamiento engañoso de Play. | ✅ Explorar muestra porteros reales aprobados (`components/GoalkeeperList.tsx`), con estados vacío y de error |
| A7 | Media | Los taps sobre notificaciones no navegan: el hook `useNotifications` existe pero no se usa. Hay dos implementaciones de registro de push y una escribe `pushTokenDebug` en Firestore en cada paso. | ⏳ Plan F1 |
| A8 | Media | `getDoc` sin `catch` en `map/` y `chat/`: si la red falla, la pantalla se queda cargando para siempre. El mapa centra en Bogotá aunque la app solo opera en Medellín. | ⏳ Plan F1 |
| A9 | Media | La subida a Storage por REST está duplicada en 4 sitios. `storageService.ts` apunta a otro bucket (`appspot.com`) y es código muerto. Se suben imágenes en base64 en memoria, con riesgo de OOM en Android de gama baja. | ⏳ Plan F1: un solo módulo con `uploadBytes` |
| A10 | Media | No hay Error Boundary ni reporte de crashes (Crashlytics o Sentry): los fallos en producción serían invisibles. | ⏳ Plan F1 |
| A11 | Baja | `components/*.tsx` son 6 archivos vacíos (0 bytes). Quedan 25 avisos de lint (variables y funciones sin usar, dependencias de hooks). | ⏳ Limpieza |
| A12 | Baja | Marca inconsistente: "Keepers" en la mayoría de pantallas y "Keeperz" en el login. | ⏳ Decisión de producto |

## 3. Dependencias

- **Expo SDK 55.0.6.** Hay parches de la misma versión (55.0.32 y equivalentes en los módulos
  `expo-*`). Aplicarlos con `npx expo install --fix`: es bajo riesgo. El SDK más reciente es el 58.
  La actualización mayor no bloquea el lanzamiento; planificarla después de publicar.
- `firebase` 12.10 → 12.19 (sin cambios de API). React Navigation tiene parches menores.
- `npm audit` reporta 52 avisos (4 críticos). Casi todos están en herramientas de build o CLI
  (`ws`, `yaml`, `zod`, `glob`…) que **no viajan en el APK**. Revisar de nuevo después de
  `expo install --fix`. **No** usar `npm audit fix --force`: degradaría Expo a la 52.
- **Paquetes sin usar:** `expo-symbols` (mete ~5 MB de fuentes Material Symbols en el bundle),
  `expo-haptics`, `expo-image`, `expo-web-browser`, `expo-font`, `@react-navigation/bottom-tabs`,
  `react-native-svg` y `@react-native-picker/picker`. Quitarlos reduce el tamaño del AAB y la
  superficie de ataque.
- Agregados en esta rama (solo desarrollo): `@firebase/rules-unit-testing` y `firebase-tools`.

## 4. Manejo de errores

Patrón dominante: `.catch(() => {})` y `catch {}` silenciosos, `console.error` sin telemetría y
alertas de éxito que no esperan la escritura. Recomendaciones:
1. Crear un helper `safeAsync(fn, mensajeUsuario)` que registre el error en Crashlytics o Sentry y
   muestre un mensaje en español.
2. Poner un Error Boundary global en `app/_layout.tsx` (expo-router exporta `ErrorBoundary`).
3. Agregar un callback de error en **todos** los `onSnapshot`. `chatService`, `walletService` y el
   admin no lo tienen.
4. Mapear los códigos de Firebase (`permission-denied`, `unavailable`, `auth/network-request-failed`)
   a mensajes en español.

## 5. Pruebas

- **Antes:** ninguna.
- **Ahora:** 30 pruebas de reglas de Firestore en emulador (registro, escalada de rol, saldo,
  servicios, chat, GPS, recargas y movimientos), ejecutadas en CI.
- **Pendiente:**
  - `jest-expo` + React Native Testing Library para el store (ciclo de vida de listeners, merge de
    servicios) y los servicios (cálculo de comisión).
  - Pruebas de las Cloud Functions con el emulador.
  - Una prueba E2E de humo con Maestro: registro → solicitud → oferta → aceptación → chat → completar.

---

## 6. Plan priorizado hacia Google Play

### Fase 0 · Contención (hoy, ~1 h) — bloqueante
1. Revocar la clave Admin SDK (C1) y revisar los logs de auditoría.
2. Exportar las reglas actuales como respaldo y desplegar `firestore.rules` y `storage.rules`
   después de probar con un build de preview.
3. Restringir las API keys en Google Cloud. La de Maps (en `app.json`) solo para el paquete
   `com.keepers.app` con el SHA-1 de firma de Play y de EAS. Las de Firebase, limitadas a las APIs
   que usan.

### Fase 1 · Estabilización (1–2 semanas)
1. **Cloud Functions** (plan Blaze): aceptar oferta, completar o cancelar con comisión y penalidad,
   aprobar o rechazar recargas, calificar (promedio real) y **todas las push**, con transacciones.
   Luego endurecer las reglas: el cliente ya no escribe `saldo`, `walletMovements` ni el `status`
   de terceros.
2. Ofertas en la subcolección `services/{id}/offers` (A3).
3. Datos sensibles en `users/{uid}/private` (C5).
4. ✅ Porteros ficticios eliminados de Explorar (A6). Desplegar `firestore.indexes.json`: el
   promedio de calificaciones necesita los índices `(confirmedGkId, gkRatingGiven)` y
   `(playerId, playerRatingGiven)`. Mientras no existan, la app muestra "—".
5. ✅ **Eliminación de cuenta** dentro de la app (Perfil → Zona de peligro) y página web
   `docs/eliminar-cuenta.html`. Falta reemplazar `{{CORREO_CONTACTO}}`, publicar la página
   (por ejemplo con GitHub Pages) y registrar su URL en Play Console.
6. Crashlytics o Sentry, Error Boundary y manejo de errores (sección 4). Unificar el registro de
   push y la navegación al tocar una notificación (A7).
7. Firebase **App Check** (Play Integrity) para Firestore y Storage.
8. `npx expo install --fix` y quitar dependencias sin usar.

### Fase 2 · Preparación de la ficha de Play (en paralelo, ~1 semana)
1. Publicar la política de privacidad en una URL pública. Debe mencionar la ubicación en primer
   plano, la cédula, los datos bancarios, Firebase y Expo.
2. Formulario de **Seguridad de los datos**: ubicación precisa, nombre, correo, teléfono,
   identificación oficial, información financiera, fotos y mensajes.
3. Declaración de permisos: hoy solo se pide ubicación en primer plano, lo cual es correcto y evita
   la revisión de ubicación en segundo plano. Avisar al portero que debe mantener la pantalla del
   mapa abierta mientras comparte su ubicación.
4. Clasificación de contenido, público objetivo (mayores de 18 por el manejo de pagos), ícono de
   512 px, gráfico destacado y capturas.
5. Si el cobro de comisiones evoluciona hacia pagos dentro de la app, revisar la política de pagos
   de Play. Un servicio físico (portero presencial) está exento de Google Play Billing.

### Fase 3 · Build y publicación (~1 semana)
1. `eas.json`: `"appVersionSource": "remote"` y `"autoIncrement": true` en production, y configurar
   `submit.production.android` con la cuenta de servicio de Play (guardada en EAS, no en el repo).
2. Activar Play App Signing y registrar el SHA-1 de firma de Play en Firebase y en la key de Maps.
3. Considerar `expo-updates` (EAS Update) para publicar correcciones de JS sin pasar por revisión.
4. Pista de **prueba cerrada**: Play exige que las cuentas personales nuevas tengan al menos 12
   testers durante 14 días seguidos antes de pasar a producción. Usa ese periodo para la prueba
   E2E de humo y para revisar Crashlytics.
5. Pasar a producción con *staged rollout* (10 % → 50 % → 100 %).

### Después del lanzamiento
- Actualizar a Expo SDK 58 y mantener el target API que exija Play.
- Pruebas unitarias y E2E en CI y alertas de Crashlytics.
- Backups programados de Firestore (export a GCS) y alertas de presupuesto en GCP.

---

## 7. Cambios incluidos en esta rama

- `store/appStore.ts`: ciclo de vida de listeners (A2), `projectId` de push desde `app.json` (A1) y
  `login` delega en `onAuthStateChanged` para no duplicar el trabajo.
- `app/goalkeeper/dashboard.tsx`: ofertas esperadas y con manejo de errores, sin push duplicada y
  sin `fetch` con `to: ""` (A4).
- `app/_layout.tsx`: handler de notificaciones con la API vigente (`shouldShowBanner/List`).
- `services/walletService.ts`, `tsconfig.json`: errores de TypeScript.
- Comillas en JSX (errores de lint) en `map`, `player` y `goalkeeper`.
- Nuevos: `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json`,
  `tests/rules/`, `.github/workflows/ci.yml` y los scripts `typecheck`, `check` y `test:rules`.
- `.gitignore`: se limpió una línea corrupta en UTF-16 y se agregaron patrones para cuentas de
  servicio y keystores.

Comandos de verificación:
```bash
npm ci
npm run check        # TypeScript + ESLint
npm run test:rules   # requiere Java 11+
npx expo export --platform android   # bundle JS
```

## 8. Fase 2 · Dinero en el servidor (C2, C3, C4, C5, A3)

Estado: **implementado y probado en emuladores; nada desplegado.**

| Hallazgo | Estado |
|---|---|
| C2 Reglas permisivas | ✅ El cliente ya no puede escribir `saldo`, `role`, `registrationStatus`, `registrationNote`, `rating`, `reviews`, `adminNotification` (solo marcar `readAt`) ni `walletMovements`. Los campos de dinero/estado del servicio solo los cambian las funciones. |
| C3 Dinero en el cliente | ✅ Cloud Functions con `runTransaction`: `completeService` (comisión 15 %), `cancelService` (penalidad 15 % al portero confirmado), `reviewRecarga` (solo admin), `reviewRegistration` (solo admin). Cada una escribe su `walletMovement` en la misma transacción. |
| A3 Ofertas no atómicas | ✅ `submitOffer` y `acceptOffer` son transaccionales; `submitOffer` valida en el servidor el bloqueo por deuda (`saldo < -5000`). |
| C4 Push desde el cliente | ✅ Los envía el servidor (`functions/src/push.ts` y los triggers `onServiceCreated`/`onServiceUpdated`). El cliente ya no lee `pushToken` ajenos ni llama a `exp.host`. |
| C5 Datos sensibles públicos | ✅ en código: `cedula`, `cedulaURL`, `banco`, `numCuenta`, `tipoCuenta` van a `users/{uid}/private/datos` (solo dueño y admin). Migración en `functions/scripts/migrate-private-data.js`, que **solo corre contra el emulador** (proyecto `demo-*`). |
| App Check / Crashlytics | ✅ `@react-native-firebase/app-check` (Play Integrity; debug en desarrollo) conectado al SDK JS con `CustomProvider` y enviado en las subidas REST a Storage; Crashlytics con `ErrorBoundary` global y `recordError` en servicios. No funcionan en Expo Go (se desactivan solos): requieren un build de desarrollo. |

Pruebas: `npm run test:rules` (53) y `npm run test:functions` (30, incluye 7 de concurrencia:
recarga + comisión simultáneas, 5 comisiones en paralelo, doble aprobación de una recarga, doble
completado, completar vs cancelar, 3 ofertas a la vez, doble aceptación).

### Orden de despliegue (cada paso requiere aprobación explícita)

1. Activar el plan **Blaze** (requisito de Cloud Functions).
2. `firebase deploy --only functions,firestore:indexes` — **antes** que las reglas.
3. Publicar en Play una versión de la app que use las funciones (la versión anterior deja de poder
   cobrar/cancelar con las reglas nuevas).
4. `firebase deploy --only firestore:rules,storage`.
5. Migrar datos privados (cambiar a propósito la protección del script, tras respaldo con
   `gcloud firestore export`).
6. Registrar el SHA‑256 de la firma de Play para Play Integrity, activar App Check en la consola y
   luego `ENFORCE_APP_CHECK=true` en las funciones.
7. Opcional: `EXPO_ACCESS_TOKEN` como secreto para la seguridad mejorada de Expo Push.
