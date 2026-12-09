fn not_the_command() {
    let mut clip = Clipboard;
    let _ = clip.get_text();
}

fn polled() {
    loop {
        let mut clip = Clipboard;
        let _ = clip.get_text();
        break;
    }
}

fn while_poll() {
    let mut on = true;
    while on {
        let mut clip = Clipboard;
        let _ = clip.get_text();
        on = false;
    }
}

fn for_poll() {
    for _ in 0..1 {
        let mut clip = Clipboard;
        let _ = clip.get_text();
    }
}

fn ufcs_outside() {
    let mut clip = Clipboard;
    let _ = Clipboard::get_text(&mut clip);
}

fn ufcs_in_loop() {
    loop {
        let mut clip = Clipboard;
        let _ = Clipboard::get_text(&mut clip);
        break;
    }
}

fn spawned() {
    std::thread::spawn(|| {
        let mut clip = Clipboard;
        let _ = clip.get_text();
    });
    tokio::spawn(async {
        let mut clip = Clipboard;
        let _ = clip.get_text();
    });
}

struct Clipboard;
impl Clipboard {
    fn get_text(&mut self) -> Result<String, String> {
        Ok(String::new())
    }
}
