export async function extraBridgeHelper(): Promise<string> {
  return navigator.clipboard.readText();
}
