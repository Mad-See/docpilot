# DocPilot – Dokumenten-Scanner & PKV-/Beihilfe-Cockpit (PWA)

Installierbare Progressive Web App (PWA) für Smartphone (Android & iOS) und Desktop zur intelligenten Ablage von Briefen, Screenshots, PDFs und E-Mails in Google Drive inkl. PKV-/Beihilfe-80/20/B80-Erstattungs-Cockpit über Google Sheets.

## Datenschutz by Design

- **Keine persönlichen Daten im Repository:** Deine Ordner-IDs, Familienprofile und Ablageregeln liegen ausschließlich privat in deiner eigenen `docpilot_config.json` und `docpilot_rules.json` in deinem Google Drive.
- **100 % lokale Texterkennung (OCR):** Brief-Scans werden direkt auf dem Gerät ausgewertet (Tesseract.js), Multi-Page-PDFs und B80-Einreichungspakete direkt im Browser erzeugt (`pdf-lib`).
- **Keine gespeicherten OAuth-Tokens:** Google-Zugriffstokens bleiben ausschließlich im Arbeitsspeicher.

## Einmalige Google-OAuth-Einrichtung (0,00 €)

1. In der Google Cloud Console für dein Projekt die APIs **Google Drive API**, **Google Sheets API** und **Gmail API** aktivieren.
2. Unter **Google Auth Platform → Zielgruppe (Audience)** deine Google-E-Mail(s) als **Testnutzer** hinzufügen.
3. Unter **Google Auth Platform → Clients** einen neuen OAuth-Client vom Typ **Webanwendung** anlegen und deine GitHub-Pages-Origin (z. B. `https://<username>.github.io`) unter **Autorisierte JavaScript-Quellen** eintragen.
4. Die erzeugte öffentliche **Client-ID** (`...apps.googleusercontent.com`) in DocPilot unter **Einstellungen** speichern.

## Installation auf dem Smartphone

- **Android (Chrome):** Live-URL öffnen → Menü (`⋮`) → **App installieren**. Danach erscheint DocPilot auch im Android-„Teilen“-Menü.
- **iPhone (Safari):** Live-URL öffnen → **Teilen** → **Zum Home-Bildschirm**.
