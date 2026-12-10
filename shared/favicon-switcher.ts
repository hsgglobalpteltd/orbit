let started = false;

export function startOrbitPwaAndFavicon(): void {
  if (typeof window === "undefined" || started) return;
  started = true;

  // Register lightweight PWA service worker
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  // Ensure Orbit favicon is active
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/png";
    document.head.appendChild(link);
  }
  link.href = "/orbit-favicon.png";
}
