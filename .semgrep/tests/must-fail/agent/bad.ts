declare function readClipboard(): Promise<string | null>;
declare function fetchTradeApi(url: string): Promise<unknown>;
declare function fetchOfficialTradeApi(url: string): Promise<unknown>;

export async function badAgent(): Promise<void> {
  await readClipboard();
  await fetchTradeApi('https://www.pathofexile.com/api/trade2/search');
  await fetchOfficialTradeApi('https://www.pathofexile.com/api/trade2/search');
  const cmd = 'read_clipboard_text';
  const other = 'fetch_trade_api';
  void cmd;
  void other;
}
