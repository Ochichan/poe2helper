export async function sneak(): Promise<string> {
  return navigator.clipboard.readText();
}

export async function sneakRead(): Promise<ClipboardItems> {
  return navigator.clipboard.read();
}
