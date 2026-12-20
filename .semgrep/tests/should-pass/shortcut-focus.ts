declare function registerGlobalShortcut(combo: string, cb: () => void): Promise<void>;
declare function focusCompactAppraisalWindow(): Promise<void>;

export function focusOnlyShortcut(): void {
  void registerGlobalShortcut('Alt+Shift+E', () => {
    void focusCompactAppraisalWindow();
  });
}
