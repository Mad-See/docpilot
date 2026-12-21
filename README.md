# DocPilot – Dokumenten-Scanner & PKV-/Beihilfe-Cockpit (PWA)

Installierbare Progressive Web App (PWA) für Smartphone (Android & iOS) und Desktop zur intelligenten Ablage von Briefen, Screenshots, PDFs und E-Mails in Google Drive inkl. PKV-/Beihilfe-80/20/B80-Erstattungs-Cockpit über Google Sheets.

## Sicherheit & Datenschutz by Design

- **Keine Fremd-CDNs & keine Google Fonts:** Tesseract-Worker, WASM-Cores und deutsches Sprachmodell (`deu.traineddata.gz`) sind vollständig lokal in `dist/tesseract/` gebündelt; Schriften nutzen das native System-Font-Set.
- **Strikte Content-Security-Policy (CSP):** `index.html` blockiert alle externen Skript- und Netzwerkziele außer den benötigten Google-Endpunkten (`accounts.google.com`, `www.googleapis.com`, `sheets.googleapis.com`, `gmail.googleapis.com`, `oauth2.googleapis.com`).
- **Keine KI-Uploads:** Externe KI-APIs sind vollständig entfernt – OCR, Klassifizierung, EXIF-Entfernung (`<canvas>`) und B80-PDF-Merge laufen zu 100 % lokal im Browser.
- **Keine persönlichen Daten im Repository:** Ordner-IDs, Familienprofile und Absenderregeln liegen privat in deiner `docpilot_config.json` und `docpilot_rules.json` in Google Drive. Geteilte Konfigurationen werden vor dem Anpinnen explizit bestätigt.
- **Minimaler OAuth-Umfang & In-Memory-Tokens:** Beim Login werden nur Drive & Sheets angefragt (`gmail.readonly` ist optional & explizit per Klick freizugeben). Zugriffs-Tokens bleiben ausschließlich im Arbeitsspeicher; beim Trennen oder bei 401 werden alle geladenen Fälle, Mails und Regeln sofort aus dem Speicher geleert.
- **Schutz vor Sheets Formula Injection & verwaisten Share-Caches:** Tabellenwerte werden mit `valueInputOption=RAW` geschrieben; der temporäre Share-Cache (`docpilot-share-v1`) wird immer im `finally`-Block, beim regulären App-Start sowie bei Service-Worker-Aktivierung gelöscht.
- **Reproduzierbare Builds:** Exakt gepinnte Versionen in `package.json` und `bun install --frozen-lockfile --ignore-scripts` in GitHub Actions.

## Einmalige Google-OAuth-Einrichtung (0,00 €)

1. In der Google Cloud Console für dein Projekt die APIs **Google Drive API** und **Google Sheets API** aktivieren (optional **Gmail API**, falls die Gmail Smart-Inbox genutzt werden soll).
2. Unter **Google Auth Platform → Zielgruppe (Audience)** den Status auf **Test** belassen und deine Google-E-Mail(s) als **Testnutzer** hinzufügen.
3. Unter **Google Auth Platform → Clients** einen neuen OAuth-Client vom Typ **Webanwendung** anlegen und deine Origin (z. B. `https://<username>.github.io`) unter **Autorisierte JavaScript-Quellen** eintragen.
4. Die erzeugte öffentliche **Client-ID** (`...apps.googleusercontent.com`) in DocPilot unter **Einstellungen** speichern oder als GitHub-Actions-Variable `VITE_GOOGLE_CLIENT_ID` hinterlegen.

## Installation auf dem Smartphone

- **Android (Chrome):** Live-URL öffnen → Menü (`⋮`) → **App installieren**. Danach erscheint DocPilot auch im Android-„Teilen“-Menü.
- **iPhone (Safari):** Live-URL öffnen → **Teilen** → **Zum Home-Bildschirm**.
