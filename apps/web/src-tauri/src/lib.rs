//! App de escritorio de Cuaderno (Windows, macOS y Linux): la misma app web en una ventana nativa.

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            if let Some(window) = app.get_webview_window("main") {
                enable_media(&window);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("no se pudo abrir Cuaderno");
}

/// Micrófono y cámara (grabar, dictar, fotos):
/// - Windows (WebView2): el sistema pregunta la primera vez; no hace falta nada aquí.
/// - macOS (WKWebView): pregunta el sistema con los textos de Info.plist.
/// - Linux (WebKitGTK): getUserMedia viene apagado; se enciende y se aceptan las solicitudes,
///   porque la ventana solo muestra la app empaquetada.
#[cfg(target_os = "linux")]
fn enable_media(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::{PermissionRequestExt, SettingsExt, WebViewExt};
        let view = webview.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_media_stream(true);
            settings.set_enable_mediasource(true);
        }
        view.connect_permission_request(|_, request| {
            request.allow();
            true
        });
    });
}

#[cfg(not(target_os = "linux"))]
fn enable_media(_window: &tauri::WebviewWindow) {}
