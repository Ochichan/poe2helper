declare function readClipboard(): Promise<string | null>;
declare function invoke(cmd: string, args?: unknown): Promise<unknown>;

export function poll(): void {
  setInterval(() => {
    void navigator.clipboard.readText();
  }, 200);
  window.setTimeout(() => {
    void readClipboard();
  }, 200);
  requestAnimationFrame(() => {
    void navigator.clipboard.read();
  });
  useEffect(() => {
    void invoke('read_clipboard_text');
  }, []);
  document.addEventListener('focus', () => {
    void readClipboard();
  });
  document.addEventListener('visibilitychange', () => {
    void navigator.clipboard?.readText();
  });
  document.addEventListener('copy', () => {
    void readClipboard();
  });
  document.onfocus = () => {
    void readClipboard();
  };
  document.onvisibilitychange = () => {
    void readClipboard();
  };
  document.oncopy = () => {
    void readClipboard();
  };
}

declare function useEffect(effect: () => void, deps: unknown[]): void;
