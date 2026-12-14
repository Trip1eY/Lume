//! CI only. Run the actual player and built frontend in WKWebView, using a
//! generated WAV in a throwaway home. No test hooks are shipped in Lume.app.
use std::{path::PathBuf, sync::mpsc, thread, time::Duration};
use tauri::{Emitter, Manager};

// Only collect fixed diagnostic labels from the disposable test window.
const DIAGNOSTICS: &str = r#"
(() => {
  const state = window.__lumeProbe = { errors: [] };
  function note(reason) {
    if (state.errors.length < 6) state.errors.push(reason);
  }
  const warn = console.warn.bind(console);
  console.warn = (...args) => {
    const tag = String(args[0]);
    if (tag.includes('native drag-drop') || tag.includes('inspect_audio_file')) {
      const error = String(args.at(-1));
      const category = /not allowed|denied/i.test(error) ? 'denied'
        : /import|module|load/i.test(error) ? 'module load'
        : /not found/i.test(error) ? 'not found' : 'other';
      note((tag.includes('drag-drop') ? 'drag/drop ' : 'metadata ') + category);
    }
    warn(...args);
  };
  window.addEventListener('securitypolicyviolation', e => note(e.effectiveDirective));
  window.addEventListener('unhandledrejection', () => note('unhandled rejection'));
  window.addEventListener('error', () => note('window error'));
})();
"#;

fn diagnostics(window: &tauri::WebviewWindow, path: &std::path::Path) {
    // Separate a missed drag event from metadata IPC and asset URL errors.
    let path = serde_json::to_string(path).unwrap();
    let _ = window.eval(format!(r#"
        (() => {{
            const probe = window.__lumeProbe;
            probe.ipc = 'waiting';
            const bridge = window.__TAURI_INTERNALS__;
            bridge.invoke('inspect_audio_file', {{path: {path}}}).then(meta => {{
                probe.ipc = meta.duration > 5 ? 'ok' : 'bad duration';
                const media = probe.media = new Audio();
                media.crossOrigin = 'anonymous';
                media.preload = 'auto';
                media.src = bridge.convertFileSrc(meta.path);
                media.load();
            }}).catch(() => probe.ipc = 'failed');
        }})();
    "#));
    thread::sleep(Duration::from_secs(3));
    let (send, receive) = mpsc::channel();
    let _ = window.eval_with_callback(r#"(() => {
        const probe = window.__lumeProbe;
        return {errors: probe.errors, ipc: probe.ipc, media: probe.media?.readyState ?? -1,
                code: probe.media?.error?.code ?? 0, focus: document.hasFocus(),
                visibility: document.visibilityState};
    })()"#, move |value| { let _ = send.send(value); });
    if let Ok(value) = receive.recv_timeout(Duration::from_secs(5)) {
        eprintln!("WebKit diagnostics: {value}");
    }
}

fn playback(app: &tauri::AppHandle, fixture: PathBuf) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("No player window")?;
    let evaluate = |script: &str| -> Result<f64, String> {
        let (send, receive) = mpsc::channel();
        window.eval_with_callback(script.to_owned(), move |value| {
            let _ = send.send(value);
        }).map_err(|e| e.to_string())?;
        let value = receive.recv_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())?;
        value.trim_matches('"').parse().map_err(|_| "No numeric response from WebKit".into())
    };
    let tick = Duration::from_millis(250);
    for _ in 0..60 {
        thread::sleep(tick);
        let ready = evaluate("Number(!!document.querySelector('.window-chrome.is-mac'))");
        if ready == Ok(1.0) {
            println!("Lume mounted in WKWebView with native window controls");
            window.eval("window.dispatchEvent(new KeyboardEvent('keydown',{code:'Enter',key:'Enter'}))")
                .map_err(|e| e.to_string())?;
            // The WebKit page may mount before its async IPC listeners are ready.
            let payload = serde_json::json!({
                "paths": [fixture], "position": { "x": 50, "y": 80 }
            });
            let mut entered = false;
            for _ in 0..20 {
                app.emit("tauri://drag-enter", &payload).map_err(|e| e.to_string())?;
                thread::sleep(Duration::from_millis(500));
                if evaluate("Number(!!document.querySelector('.drag-overlay'))")? == 1.0 {
                    entered = true;
                    break;
                }
            }
            if !entered {
                diagnostics(&window, &fixture);
                return Err("Player never received drag-enter".into());
            }
            println!("Player acknowledged drag-enter");
            thread::sleep(Duration::from_millis(500));
            app.emit("tauri://drag-drop", &payload).map_err(|e| e.to_string())?;
            let mut progress = -1.0;
            for attempt in 0..60 {
                thread::sleep(tick);
                progress = evaluate("(() => {
                    const rail = document.querySelector('.dock-scrubber-input');
                    if (!rail) return -3;
                    if (rail.disabled) return -2;
                    return Number(rail.max) > 5 ? Number(rail.value) : -1;
                })()")?;
                if attempt == 4 || attempt == 12 {
                    let status = evaluate("(() => {
                        const toast = document.querySelector('.lume-toast')?.textContent || '';
                        if (toast.includes('已加入')) return 1;
                        return toast ? 2 : 0;
                    })()")?;
                    println!("Playback probe: position={progress}, notice={status} (1 imported, 2 other)");
                }
                if progress >= 1.5 {
                    println!("Local WAV loaded and playback reached {progress:.2}s");
                    return Ok(());
                }
            }
            diagnostics(&window, &fixture);
            return Err(format!("Playback did not advance (last position {progress})"));
        }
    }
    Err("Lume failed to mount in WKWebView".into())
}

fn main() {
    assert!(cfg!(target_os = "macos") && cfg!(feature = "custom-protocol"));
    let fixture = PathBuf::from(std::env::var_os("LUME_TEST_WAV").expect("missing test audio"));
    assert!(fixture.is_file());
    let app = lume_player_lib::player_builder()
        .plugin(tauri::plugin::Builder::<tauri::Wry>::new("playback-probe")
            .js_init_script(DIAGNOSTICS)
            .build())
        .build(tauri::generate_context!())
        .expect("building player");
    // Tauri creates configured windows during setup, after build() returns.
    app.run(move |handle, event| {
        if matches!(event, tauri::RunEvent::Ready) {
            let handle = handle.clone();
            let fixture = fixture.clone();
            thread::spawn(move || match playback(&handle, fixture) {
                Ok(()) => handle.exit(0),
                Err(reason) => {
                    eprintln!("{reason}");
                    handle.exit(1);
                }
            });
        }
    });
}
