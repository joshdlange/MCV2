---
name: Vault Updating page
description: Design and constraints for the startup "Vault is Updating" page shown during publishes/restarts.
---
- The page polls /health for startupComplete and reloads once; the meta refresh lives only in <noscript>. A plain meta refresh restarts every animation, which is why the old page looked static.
- Its images live in client/public/vault-updating and are served by the startup gate itself. Gated asset requests otherwise get the HTML page, because image Accept headers include */* and so `req.accepts("html")` matches.
- Keep the text "Vault is updating", status 200, no-store and Retry-After: 2; the startup-gate test checks them.
- The user (Dec 2026) wanted it more appealing: logo plus spinning card images. This is not the native splash; the continuous-footage rule applies only to the native launch video.
