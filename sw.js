self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;

  const requestUrl = new URL(event.request.url);
  const scopeUrl = new URL(self.registration.scope);
  const appPath = new URL("index.html", scopeUrl).pathname;
  const splashUrl = new URL("splash.html", scopeUrl);

  // Direct links to the app must show the Tower Sky welcome screen first.
  if (requestUrl.pathname === appPath && requestUrl.searchParams.get("fromSplash") !== "1") {
    event.respondWith(Response.redirect(splashUrl.href, 302));
  }
});
