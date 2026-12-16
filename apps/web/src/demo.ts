export const publicDemo = false;
export const demoInputs = [] as const;
export const validDemoFilters: (params: URLSearchParams) => boolean = () => true;
// The packaged demo server and the development server supply the same snapshot clock.
export const demoNow = typeof document === "undefined" ? undefined :
  Number(document.documentElement.dataset.demoNow) || undefined;

export function preferenceKey(key: string): string {
  return demoNow ? "demo." + key : key;
}

// An open tab can outlive its server. Never show a different server mode under this tab's label.
export async function apiFetch(url: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("X-RepoSpend-Mode", demoNow ? "demo" : "local");
  const response = await fetch(url, { ...init, headers });
  if (response.status === 409) throw new Error("Dashboard mode changed. Reload the page to continue.");
  return response;
}
