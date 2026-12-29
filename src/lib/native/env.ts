/** True inside the Tauri webview (Android / Windows app). Always false on the server and in a normal browser. */
export function isNative(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
