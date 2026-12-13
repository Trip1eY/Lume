// Debug-only stdio bridge for the Vite development server. No listener or file arguments.
#[cfg(debug_assertions)]
fn main() {
    use serde::Deserialize;
    use serde_json::{json, Value};
    use std::io::{self, BufRead, Write};
    use std::thread;

    #[derive(Deserialize)]
    struct Message {
        id: u64,
        request: Value,
    }

    fn reply(id: u64, result: Result<Value, String>) {
        let line = match result {
            Ok(value) => json!({ "id": id, "value": value }),
            Err(error) => json!({ "id": id, "error": error }),
        };
        let mut stdout = io::stdout().lock();
        let _ = writeln!(stdout, "{line}");
        let _ = stdout.flush();
    }

    fn run(Message { id, request }: Message) {
        let result = std::panic::catch_unwind(|| lume_player_lib::lyric_ai_dev(request))
            .unwrap_or_else(|_| Err("本地歌词处理失败".into()));
        reply(id, result);
    }

    // Keep uploads in order while allowing cancellation/status during long inference.
    let mut jobs: Vec<thread::JoinHandle<()>> = Vec::new();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(msg) = serde_json::from_str::<Message>(&line) else {
            break;
        };
        match msg.request["op"].as_str() {
            Some("finish") => {
                jobs.retain(|job| !job.is_finished());
                if jobs.len() >= 2 {
                    reply(msg.id, Err("歌词分析繁忙，请稍后重试".into()));
                } else {
                    jobs.push(thread::spawn(move || run(msg)));
                }
            }
            Some("status" | "model" | "start" | "append" | "cancel" | "importZip") => run(msg),
            _ => reply(msg.id, Err("开发版不支持此操作".into())),
        }
    }
}

#[cfg(not(debug_assertions))]
fn main() {}
