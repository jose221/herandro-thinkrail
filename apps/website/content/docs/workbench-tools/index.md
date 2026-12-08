---
title: "Debug, Emulador Android, Browser y Agentes ACP"
slug: workbench-tools
order: 3
description: "Cómo se activan, configuran y operan (por ti o por la IA) el debugger multi-framework, el emulador Android, el navegador integrado y los agentes ACP."
---

ThinkRail incluye herramientas nativas de ejecución, depuración, móvil y web directamente en el workbench. Aquí se detalla qué está activo siempre, qué se inicia bajo demanda y cómo configurarlo.

## 1. Run & Debug Zero-Config Multi-Framework

- **Estado:** Siempre activo por defecto en todos los proyectos (no requiere configuración manual).
- **Detección automática:** Escanea tu workspace y detecta Go, React, Vite, Python, .NET Core, PHP (Xdebug), Rust y Java/Gradle. Si tu proyecto combina varios (por ejemplo, backend en Go + frontend en React/Vite + app Android), sintetiza automáticamente una opción compuesta **`All: ...`** en la barra superior.
- **Panel de Depuración:**
  - Barra lateral **redimensionable** (arrastra el divisor) para **Breakpoints** y **Call Stack**.
  - Pestañas de **Variables**, **Watch** y **Consola** REPL interactiva.
- **Control desde la IA:** El agente cuenta con tools dedicadas (`debug_state`, `debug_run`, `debug_start`, `debug_stop`, `debug_restart`, `debug_add_breakpoint`, `debug_toggle_breakpoint`, `debug_remove_breakpoint`, `debug_continue`, `debug_pause`, `debug_step`, `debug_stack_trace`, `debug_variables`, `debug_evaluate`) sincronizadas en vivo con la barra superior y el editor.

## 2. Emulador Android

- **Activación:** Bajo demanda desde el panel **Emulador** en la barra lateral derecha (o cuando la IA invoca `android_emulator_start`). Utiliza el Android SDK y los AVDs ya instalados en tu equipo, y se detiene automáticamente tras **5 minutos de inactividad**.
- **Configuración (se guarda automáticamente):**
  - **AVD:** Elige cualquier dispositivo virtual instalado.
  - **Modo de rendimiento:** `Bajos recursos` (`eco`), `Eficiente` (`balanced`, por defecto) o `Rendimiento` (`performance` con `-gpu host` y refresco rápido). Puedes cambiarlo en vivo sin reiniciar.
  - **Pantalla:** `Embebida` dentro del panel o `Ventana nativa GPU` en macOS para máxima fluidez sin compresión.
  - **Puerto (`adb reverse`):** Reenvía puertos locales (por ejemplo `8081` para Metro o `5173` para Vite) con un clic.
- **Interacción y Logcat:**
  - Toca, desliza y **escribe directamente con tu teclado** sobre la pantalla embebida (`Enter`, `Backspace`, `Escape` → `back`).
  - Consola **Logcat en vivo** en la parte inferior con filtros (`ALL`, `V`, `D`, `I`, `W`, `E`), búsqueda, auto-scroll y botón **Preguntar a la IA**.
  - La IA dispone de `android_emulator_ui_hierarchy` (`uiautomator dump`) para leer coordenadas exactas antes de hacer tap, además de `android_emulator_reverse`, `android_emulator_clear_logs`, `android_emulator_launch_app` y `android_emulator_current_activity`.

## 3. Browser Integrado

- **Estado:** Siempre disponible en la barra lateral derecha (**Browser**).
- **Uso:** Abre URLs locales (`http://localhost:...`) o remotas junto a tu código y debugger para validar cambios visuales, consola y peticiones sin cambiar de ventana. La IA puede navegar e inspeccionarlo mediante las tools `browser_*`.

## 4. Agentes ACP (Antigravity, Droid y compatibles)

- **Estado:** Opcional; se configura en **Settings → Agentes ACP**.
- **Cómo configurarlo:**
  1. Usa el formulario visual o el editor JSON para **Añadir**, **Editar**, **Habilitar/Deshabilitar** o **Eliminar** clientes ACP.
  2. Haz clic en **Probar comando** para verificar el adaptador.
  3. Haz clic en **Iniciar sesión**: ThinkRail muestra la **URL de autenticación OAuth** y códigos de verificación en vivo dentro de la misma ventana.
  4. Usa **Listar modelos** para descubrir los modelos que expone el adaptador y **Cerrar sesión** cuando necesites revocar credenciales.
- **Aislamiento:** Los chats ACP mantienen sus propias sesiones, historial y selector de modelos separados de `pi`.
