declare function readClipboard(): Promise<string | null>;

export async function onButtonClick(): Promise<void> {
  const text = await readClipboard();
  void text;
}
