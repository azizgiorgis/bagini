# Fixing "This browser or app may not be secure" in an Electron browser

*A practical guide from building Bagin, a privacy-focused Electron browser. Türkçe sürüm: [google-giris-rehberi](google-giris-rehberi.md).*

If you build a browser or a webview-based app on Electron and Google sign-in suddenly shows **"This browser or app may not be secure"**, this guide describes what happened to us, what did not work, and the setup that finally did. It reflects Bagin 0.1.54 (Electron 45, Chromium 156). Google can change its checks at any time, so treat this as a field report, not a guarantee.

### 1. The symptom

Sign-in on `accounts.google.com` stopped working inside Bagin. Google showed its "unsupported browser" message and refused to continue. Other sites loaded normally.

### 2. What we tried first (and why it was a dead end)

Our first reaction was the common one: make the browser look like Chrome everywhere. We sent a Chrome-style `User-Agent` for all sites. Sign-in kept failing, and the approach had a second cost: a browser that tells every website it is Chrome is a less honest and harder-to-maintain browser.

The lesson we took from this: on Google's sign-in pages, **claiming to be something you are not was the riskier choice**, not the safer one. We cannot see Google's checks, so we do not claim to know exactly which signal triggers the block. We only report what we observed.

### 3. What worked

We inverted the logic:

- **Default: leave Electron's native identity untouched.** No `User-Agent` override, no header rewriting, no debugger attached. Pages see what Electron really is.
- **Exception: a very short allowlist that needs a Chrome identity.** Today that is only `web.whatsapp.com` and its subdomains, because WhatsApp Web refuses non-Chrome user agents.

Google sign-in hosts (`accounts.google.com`, `accounts.youtube.com`, `consent.google.com`, `myaccount.google.com`, `ogs.google.com`, plus helper hosts such as `fonts.gstatic.com` and `lh3.googleusercontent.com`) stay on the native identity. Sign-in worked again.

### 4. How the Chrome identity is applied for the exception

For the allowlisted hosts only, Bagin sets a consistent identity at every layer, because a half-applied identity is easy to detect:

- `User-Agent` on the `WebContents` (`contents.setUserAgent`) and on outgoing HTTP requests.
- Client Hints request headers (`Sec-CH-UA`, `Sec-CH-UA-Mobile`, `Sec-CH-UA-Platform`) on HTTPS requests only.
- `Accept-Language` derived from the system locale.
- `navigator.userAgentData` and `navigator.platform` through the DevTools protocol (`Emulation.setUserAgentOverride` with `userAgentMetadata`). The brand list uses the real Chromium version and our own brand name, and deliberately does **not** claim "Google Chrome".

The network-level part is a single `webRequest.onBeforeSendHeaders` handler that changes headers only when the current identity for that tab is the Chrome one.

### 5. The part that is easy to get wrong: identity must follow navigation

Identity is not a per-app setting, it is per tab and per navigation. We had to switch it back and forth correctly:

- WhatsApp → Google sign-in: reset to native, detach the debugger.
- Google sign-in → WhatsApp: apply the Chrome identity again.
- Mid-redirect chains: do not install an identity in the middle of a redirect.
- Popups and auxiliary windows: they open as their own `WebContents`, so they need the same logic on open, on `will-navigate`, on `did-start-navigation` and on `will-redirect`.
- When you leave an allowlisted host, always clean up, otherwise the override leaks into the next site.

We covered these transitions with unit tests (`apply` → `reset` → `apply` sequences, non-allowlisted hosts never touched, look-alike domains such as `accounts.google.com.evil.example` or `notweb.whatsapp.com` never matched).

### 6. Pitfalls we hit

- **Allowlist matching must be exact.** Match the host and its real subdomains, not a substring.
- **Test in a packaged build and with a clean profile.** Behaviour in `npm run dev` and in an installed app can differ.
- **Use a separate dev profile.** Signing in repeatedly during testing can log you out of your real accounts.
- **Do not add "Google Chrome" to Client Hints** unless you really are Chrome.

### 7. Checklist

1. Reproduce with a clean profile and the packaged build.
2. Remove global `User-Agent` overrides. Start from the native identity.
3. Add an identity override only for a named host that truly needs it.
4. Apply every layer together (UA, Client Hints, `Accept-Language`, `navigator.userAgentData`) or none.
5. Re-evaluate identity on every navigation, popup and redirect.
6. Write tests for transitions and for look-alike hostnames.

### 8. Limits

This is what worked for us on one version combination. We do not control Google's checks, they may change without notice, and we cannot promise it will keep working. If it breaks again, start from checklist step 1.

*Written 2026-12-20 by the Bagin project.*
