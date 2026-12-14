declare function registerGlobalShortcut(combo: string, cb: () => void): Promise<void>;
declare function readClipboard(): Promise<string | null>;
declare function fetchTradeApi(url: string): Promise<unknown>;

export function badShortcut(): void {
  void registerGlobalShortcut('Alt+Shift+E', () => {
    void readClipboard();
    void fetchTradeApi('https://www.pathofexile.com/api/trade2/search/poe2/Standard');
  });
}
