import "@testing-library/jest-dom/vitest";

// Node 25+ defines globalThis.localStorage as an experimental getter returning
// undefined when --localstorage-file is omitted, shadowing jsdom's Storage.
if (typeof globalThis.localStorage === "undefined" || typeof globalThis.localStorage.clear !== "function") {
  const fallback =
    typeof window !== "undefined" && typeof window.localStorage?.clear === "function"
      ? window.localStorage
      : (() => {
          const store = new Map<string, string>();
          return {
            get length() {
              return store.size;
            },
            clear() {
              store.clear();
            },
            getItem(key: string) {
              return store.has(key) ? store.get(key)! : null;
            },
            key(index: number) {
              return [...store.keys()][index] ?? null;
            },
            removeItem(key: string) {
              store.delete(key);
            },
            setItem(key: string, value: string) {
              store.set(String(key), String(value));
            },
          } satisfies Storage;
        })();

  Object.defineProperty(globalThis, "localStorage", {
    value: fallback,
    configurable: true,
    writable: true,
  });
}
