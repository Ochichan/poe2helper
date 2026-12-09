fn banned_apis() {
    let _ = ReadProcessMemory;
    let _ = WriteProcessMemory;
    let _ = OpenProcess;
    let _ = process_vm_readv;
    let _ = ptrace;
    let _ = task_for_pid;
    let _ = mach_vm_read;
    let _ = SendInput;
    let _ = keybd_event;
    let _ = mouse_event;
    let _ = CGEventPost;
    let _ = CGEventCreateKeyboardEvent;
    let _ = CGWindowListCreateImage;
    let _ = BitBlt;
    let _ = SCStream;
    let _ = SetWindowsHookEx;
}
