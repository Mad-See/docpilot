import type { DocPilotConfig } from '../types';

export const CONFIG_FILE_NAME = 'docpilot_config.json';
export const PKV_SHEET_TITLE = '00_PKV_Beihilfe_Uebersicht';
export const RULES_FILE_NAME = 'docpilot_rules.json';

/**
 * Privacy-safe generic default configuration shown before Google Drive login.
 * Upon connecting Google Drive, DocPilot automatically loads your private
 * `docpilot_config.json` from Google Drive containing your real folder IDs,
 * family profiles, and custom sender hints.
 */
export const DEFAULT_CONFIG: DocPilotConfig = {
  version: 1,
  householdName: 'Meine Dokumente',
  rootFolderId: '',
  gesundheitFolderId: '',
  taxFolderPath: '04_Steuern/2026',
  kfzVersicherungPath: '05_Versicherungen/KFZ_Versicherungen',
  bescheidPaths: {
    beihilfe: '06_Gesundheit/05_Erstattungsbescheide/Beihilfe/2026',
    pkv: '06_Gesundheit/05_Erstattungsbescheide/PKV/2026',
    b80: '06_Gesundheit/05_Erstattungsbescheide/Zusatz_B80/2026',
  },
  persons: [
    {
      id: 'Person1',
      label: 'Person 1 (PKV)',
      profileType: 'pkv_100',
      aliases: ['person1'],
      openPath: '06_Gesundheit/01_Person1/Rechnungen_Offen',
      openId: '',
      archivePath: '06_Gesundheit/01_Person1/Rechnungen_Archiv/2026',
      archiveId: '',
    },
    {
      id: 'Person2',
      label: 'Person 2 (Beihilfe)',
      profileType: 'beihilfe_own',
      aliases: ['person2'],
      openPath: '06_Gesundheit/02_Person2/Rechnungen_Offen',
      openId: '',
      archivePath: '06_Gesundheit/02_Person2/Rechnungen_Archiv/2026',
      archiveId: '',
    },
    {
      id: 'Kind1',
      label: 'Kind 1 (80/20/B80)',
      profileType: 'kind_80_20_b80',
      aliases: ['kind1'],
      openPath: '06_Gesundheit/03_Kind1/Rechnungen_Offen',
      openId: '',
      archivePath: '06_Gesundheit/03_Kind1/Rechnungen_Archiv/2026',
      archiveId: '',
    },
    {
      id: 'Kind2',
      label: 'Kind 2 (80/20/B80)',
      profileType: 'kind_80_20_b80',
      aliases: ['kind2'],
      openPath: '06_Gesundheit/04_Kind2/Rechnungen_Offen',
      openId: '',
      archivePath: '06_Gesundheit/04_Kind2/Rechnungen_Archiv/2026',
      archiveId: '',
    },
  ],
  vehicles: [
    { label: 'Fahrzeug 1', path: '08_Mobilitaet/Fahrzeuge/Fahrzeug_1', pattern: 'kfz|auto' },
  ],
  senderHints: [
    { pattern: 'beihilfe|lbv|landesamt f[üu]r besoldung', label: 'Beihilfe' },
    { pattern: 'finanzamt', label: 'Finanzamt' },
    { pattern: 'hausverwaltung|weg', label: 'Hausverwaltung' },
  ],
  folders: [
    {
      path: '00_Posteingang',
      id: '',
      description: 'Unsortierte Scans / später zuordnen',
      keywords: ['posteingang', 'scan'],
    },
    {
      path: '02_Wohnen_und_Immobilien',
      id: '',
      description: 'Wohnen, Nebenkosten, Hausverwaltung, Strom, Gas',
      keywords: ['wohnung', 'hausverwaltung', 'strom', 'gas', 'nebenkosten'],
    },
    {
      path: '03_Finanzen_und_Banken',
      id: '',
      description: 'Banken, Depots, Altersvorsorge',
      keywords: ['bank', 'kontoauszug', 'depot', 'kreditkarte'],
    },
    {
      path: '04_Steuern/2026',
      id: '',
      description: 'Steuerjahr 2026 – Bescheide, Spenden, Steuerreports',
      keywords: ['finanzamt', 'einkommensteuer', 'steuerbescheid', 'lohnsteuer', 'elster'],
    },
    {
      path: '05_Versicherungen/KFZ_Versicherungen',
      id: '',
      description: 'KFZ-Policen & Beitragsrechnungen (+ Auto-Shortcut)',
      keywords: ['kfz-versicherung', 'kraftfahrtversicherung', 'kasko', 'evb'],
    },
    {
      path: '06_Gesundheit/05_Erstattungsbescheide/Beihilfe/2026',
      id: '',
      description: 'Beihilfebescheide',
      keywords: ['beihilfebescheid', 'beihilfe', 'lbv'],
    },
    {
      path: '06_Gesundheit/05_Erstattungsbescheide/PKV/2026',
      id: '',
      description: 'PKV-Erstattungsbescheide',
      keywords: ['erstattungsbescheid', 'leistungsabrechnung', 'pkv'],
    },
    {
      path: '06_Gesundheit/05_Erstattungsbescheide/Zusatz_B80/2026',
      id: '',
      description: 'Zusatzversicherung / Beihilfeergänzungstarif B80',
      keywords: ['b80', 'beihilfeergänzung', 'ergänzungstarif'],
    },
    {
      path: '09_Vertraege_und_Einkaeufe/Garantien_und_Belege',
      id: '',
      description: 'Kaufbelege & Garantien',
      keywords: ['rechnung', 'bestellung', 'garantie', 'kaufbeleg'],
    },
    {
      path: '09_Vertraege_und_Einkaeufe/Vorlagen_und_Muster',
      id: '',
      description: 'Briefvorlagen, Kündigungsmuster & Standarddokumente',
      keywords: ['vorlage', 'standardbrief', 'muster', 'kündigungsmuster'],
    },
    {
      path: '10_Reisen_und_Freizeit/Reisen',
      id: '',
      description: 'Urlaube & Reisen: Flüge, Hotels, Ferienwohnungen, Mietwagen',
      keywords: ['flug', 'flight', 'boarding', 'hotel', 'booking.com', 'airbnb', 'mietwagen', 'urlaub'],
    },
    {
      path: '10_Reisen_und_Freizeit/Freizeit_Events_und_Buchungen',
      id: '',
      description: 'Therme & Wellness, Massage, Konzerte, Ausflüge, Restaurants, Tickets & Gutscheine',
      keywords: [
        'gutschein',
        'ticket',
        'konzert',
        'eintritt',
        'therme',
        'mineralbad',
        'wellness',
        'massage',
        'sauna',
        'spa',
        'ausflug',
        'restaurant',
        'reservierung',
        'event',
        'freizeit',
      ],
    },
  ],
};
