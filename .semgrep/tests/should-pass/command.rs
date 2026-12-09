fn read_clipboard_text() -> Result<String, String> {
    let mut clip = Clipboard;
    clip.get_text().map_err(|e| e.to_string())
}

fn tail_like_the_log_watcher() {
    std::thread::spawn(|| {
        let mut running = true;
        while running {
            running = false;
        }
    });
}

struct Clipboard;
impl Clipboard {
    fn get_text(&mut self) -> Result<String, String> {
        Ok(String::new())
    }
}
