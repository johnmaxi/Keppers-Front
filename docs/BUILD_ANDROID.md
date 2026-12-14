# Build de prueba para Android (APK)

El APK se compila en la nube de Expo (EAS) con el perfil `preview` de `eas.json`
(`distribution: internal`, `buildType: apk`). Hace falta iniciar sesión en la cuenta de Expo
dueña del proyecto (`owner: johnlop17` en `app.json`).

## ⚠️ Antes de compilar: qué versión probar

Desde el commit `d1c2844` la app llama a Cloud Functions para ofertar, aceptar, completar y
cancelar servicios, y para que el admin apruebe recargas y registros. **Esas funciones todavía no
están desplegadas**, así que en un APK de esta rama esas acciones fallarán con un error. Login, chat,
mapa y solicitar recargas deberían funcionar. El registro guarda cédula y banco en
`users/{uid}/private/datos`: depende de que las reglas en vivo permitan esa subcolección, y los
usuarios existentes no mostrarán esos datos (perfil, panel admin) hasta migrarlos.

| Quieres probar… | Compila desde |
|---|---|
| Cambios de Google Play (eliminar cuenta, porteros reales, calificaciones) con el backend actual | commit `0bb412c` |
| La app completa con dinero en el servidor | esta rama, **después** de desplegar las funciones (requiere el plan Blaze y aprobación) |

Para compilar un commit concreto: `git checkout 0bb412c` antes de `eas build`.
Ojo: con el despliegue de las reglas nuevas, la versión `0bb412c` deja de poder completar o cancelar.

## Pasos (en tu computador)

```bash
# 1. Requisitos: Node 22 y Git
git clone https://github.com/johnmaxi/Keppers-Front.git
cd Keppers-Front
git checkout claude/gracious-cerf-t4xy6u     # o: git checkout 0bb412c
npm ci

# 2. Iniciar sesión en Expo
npx eas-cli@latest login

# 3. Compilar el APK en la nube (10–20 min)
npx eas-cli@latest build --platform android --profile preview
```

La primera vez EAS pregunta si genera un keystore de Android: responde **sí** y deja que EAS lo
guarde (no lo subas al repositorio).

## Instalar en el teléfono

1. Al terminar, EAS muestra un enlace y un código QR (también en expo.dev → proyecto → Builds).
2. Abre el enlace en el teléfono Android y descarga el `.apk`.
3. Permite “Instalar apps desconocidas” para el navegador cuando Android lo pida, e instala.
4. Si ya tenías una versión instalada con otra firma, desinstálala antes.

## Notas

- App Check y Crashlytics solo se activan en builds como este (no en Expo Go). App Check está en
  modo registro: mientras no se active la verificación en la consola, no bloquea nada.
- Para ver los errores en Crashlytics: consola de Firebase → Crashlytics (los informes aparecen
  tras reabrir la app).
- Build para Play Store: `npx eas-cli@latest build --platform android --profile production`
  (genera un `.aab`). Antes, sube `versionCode` en `app.json`.
- Alternativa sin EAS (requiere Android Studio/SDK y JDK 17):
  `npx expo prebuild --platform android && cd android && ./gradlew assembleRelease`
  (el APK queda en `android/app/build/outputs/apk/release/`, firmado con la clave de debug).
