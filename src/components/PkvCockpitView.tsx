import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ExternalLink,
  FileStack,
  Plus,
  RefreshCw,
  Share2,
} from 'lucide-react';
import { downloadDriveFileBlob, moveFileBetweenFolders } from '../services/driveService';
import { mergePdfs } from '../services/pdfBuilder';
import type { ConfirmActionState, DocPilotConfig, PkvCase, TrackStatus } from '../types';
import { normalizeProfileType } from '../types';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface Props {
  isConnected: boolean;
  onConnect: () => void;
  config: DocPilotConfig;
  cases: PkvCase[];
  sheetUrl: string | null;
  syncing: boolean;
  onSyncSheet: () => Promise<void>;
  onUpsertCase: (updated: PkvCase) => Promise<void>;
  onRequestConfirm: (action: ConfirmActionState) => void;
}

function fmtEur(n: number): string {
  return `${n.toFixed(2).replace('.', ',')}\u00A0€`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysSince(isoDate: string): number {
  if (!isoDate) return 0;
  const diff = Date.now() - Date.parse(isoDate);
  return Number.isNaN(diff) ? 0 : Math.floor(diff / 86_400_000);
}

function getCaseCategory(c: PkvCase): 'handeln' | 'wartet' | 'fertig' {
  if (c.archived) return 'fertig';
  if (!c.paid) return 'handeln';
  if (c.beihilfeStatus === 'offen' || c.pkvStatus === 'offen' || c.b80Status === 'handlungsbedarf') {
    return 'handeln';
  }
  if (
    c.beihilfeStatus === 'eingereicht' ||
    c.pkvStatus === 'eingereicht' ||
    c.b80Status === 'eingereicht'
  ) {
    return 'wartet';
  }
  return 'fertig';
}

function trackPillClass(st: TrackStatus): string {
  if (st === 'erstattet') return 'pill success';
  if (st === 'offen' || st === 'handlungsbedarf') return 'pill danger';
  if (st === 'eingereicht' || st === 'gekuerzt') return 'pill warning';
  return 'pill';
}

export function PkvCockpitView({
  isConnected,
  onConnect,
  config,
  cases,
  sheetUrl,
  syncing,
  onSyncSheet,
  onUpsertCase,
  onRequestConfirm,
}: Props) {
  const [personFilter, setPersonFilter] = useState<string>('Alle');
  const [statusFilter, setStatusFilter] = useState<'Alle' | 'handeln' | 'wartet' | 'fertig'>('Alle');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [b80Busy, setB80Busy] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const defaultChild =
    config.persons.find((p) => normalizeProfileType(p.profileType) === 'kind_80_20_b80')?.id ||
    config.persons[0]?.id ||
    'Kind1';
  const [newPerson, setNewPerson] = useState<string>(defaultChild);
  const [newProvider, setNewProvider] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDate, setNewDate] = useState(todayIso());
  const [newAmount, setNewAmount] = useState('');

  const selectedCase = useMemo(
    () => cases.find((c) => c.caseId === selectedId) || null,
    [cases, selectedId]
  );

  const kpis = useMemo(() => {
    let ausgelegt = 0;
    let erstattet = 0;
    let ueberfaellig = 0;
    for (const c of cases) {
      if (c.paid) ausgelegt += c.totalAmount;
      erstattet += c.beihilfeAmount + c.pkvAmount + c.b80Amount;
      const bhDays = c.beihilfeStatus === 'eingereicht' ? daysSince(c.beihilfeSubmittedDate) : 0;
      const pkvDays = c.pkvStatus === 'eingereicht' ? daysSince(c.pkvSubmittedDate) : 0;
      const b80Days = c.b80Status === 'eingereicht' ? daysSince(c.b80SubmittedDate) : 0;
      if (Math.max(bhDays, pkvDays, b80Days) >= 30) ueberfaellig += 1;
    }
    return {
      ausgelegt,
      erstattet,
      offen: Math.max(0, ausgelegt - erstattet),
      ueberfaellig,
    };
  }, [cases]);

  const filteredCases = useMemo(() => {
    return cases.filter((c) => {
      if (personFilter !== 'Alle' && c.person !== personFilter) return false;
      if (statusFilter !== 'Alle' && getCaseCategory(c) !== statusFilter) return false;
      return true;
    });
  }, [cases, personFilter, statusFilter]);

  const handleCreateManualCase = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(newAmount.replace(',', '.'));
    if (!newProvider.trim() || !Number.isFinite(amt) || amt <= 0) return;

    const pCfg = config.persons.find((p) => p.id === newPerson) || config.persons[0];
    const pType = normalizeProfileType(pCfg.profileType);
    let maxNum = 0;
    for (const c of cases) {
      const m = c.caseId.match(/-(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    const caseId = `G${newDate.slice(2, 4) || '26'}-${String(maxNum + 1).padStart(3, '0')}`;
    const isChild = pType === 'kind_80_20_b80';

    const item: PkvCase = {
      caseId,
      person: pCfg.id,
      profileType: pType,
      provider: newProvider.trim(),
      description: newDesc.trim() || 'Arztrechnung',
      invoiceDate: newDate,
      dueDate: newDate,
      totalAmount: Number(amt.toFixed(2)),
      paid: false,
      paidDate: '',
      beihilfeStatus: isChild || pType === 'beihilfe_own' ? 'offen' : 'nicht_noetig',
      beihilfeSubmittedDate: '',
      beihilfeReimbursedDate: '',
      beihilfeAmount: 0,
      beihilfeDocId: '',
      beihilfeDocName: '',
      pkvStatus: isChild || pType === 'pkv_100' ? 'offen' : 'nicht_noetig',
      pkvSubmittedDate: '',
      pkvReimbursedDate: '',
      pkvAmount: 0,
      pkvDocId: '',
      pkvDocName: '',
      b80Status: 'nicht_noetig',
      b80SubmittedDate: '',
      b80ReimbursedDate: '',
      b80Amount: 0,
      b80DocId: '',
      b80DocName: '',
      invoiceDriveFileId: '',
      invoiceFilename: '',
      invoiceFolderPath: pCfg.openPath,
      archived: false,
      notes: '',
      updatedAt: todayIso(),
    };

    await onUpsertCase(item);
    setShowNewForm(false);
    setNewProvider('');
    setNewDesc('');
    setNewAmount('');
    setSelectedId(caseId);
  };

  const handleUpdateField = async (c: PkvCase, patch: Partial<PkvCase>) => {
    const next: PkvCase = { ...c, ...patch, updatedAt: todayIso() };
    const pType = normalizeProfileType(next.profileType);

    if (
      pType === 'kind_80_20_b80' &&
      (next.beihilfeStatus === 'erstattet' || next.beihilfeStatus === 'gekuerzt')
    ) {
      const expected80 = Number((next.totalAmount * 0.8).toFixed(2));
      if (next.beihilfeAmount < expected80 - 0.5) {
        next.beihilfeStatus = 'gekuerzt';
        if (next.b80Status === 'nicht_noetig') {
          next.b80Status = 'handlungsbedarf';
        }
      } else {
        next.beihilfeStatus = 'erstattet';
        if (next.b80Status === 'handlungsbedarf') {
          next.b80Status = 'nicht_noetig';
        }
      }
    }

    await onUpsertCase(next);
  };

  const handleArchiveCase = (c: PkvCase) => {
    const pCfg = config.persons.find((p) => p.id === c.person);
    const archivePath = pCfg?.archivePath || '06_Gesundheit';
    onRequestConfirm({
      title: 'Fall abschließen & archivieren',
      actionLabel:
        c.invoiceDriveFileId && pCfg?.openId && pCfg?.archiveId
          ? 'Rechnung in Drive ins Jahresarchiv verschieben & Status abschließen'
          : 'Fall im Google Sheet als abgeschlossen markieren',
      targetDescription: `Dokumente/${archivePath}/`,
      itemCount: 1,
      details: [
        `Fall: ${c.caseId} · ${c.person} · ${c.provider} (${fmtEur(c.totalAmount)})`,
        `Gesamterstattung: ${fmtEur(c.beihilfeAmount + c.pkvAmount + c.b80Amount)}`,
      ],
      onConfirm: async () => {
        if (isConnected && c.invoiceDriveFileId && pCfg?.openId && pCfg?.archiveId) {
          await moveFileBetweenFolders(c.invoiceDriveFileId, pCfg.openId, pCfg.archiveId);
        }
        await onUpsertCase({
          ...c,
          archived: true,
          invoiceFolderPath: archivePath,
          updatedAt: todayIso(),
        });
        setStatusNotice(`Fall ${c.caseId} abgeschlossen und nach ${archivePath} archiviert.`);
      },
    });
  };

  const handleBuildB80Package = async (c: PkvCase) => {
    if (!isConnected) {
      onConnect();
      return;
    }
    if (!c.invoiceDriveFileId || !c.beihilfeDocId) {
      setStatusNotice(
        'Für das automatische B80-PDF-Paket müssen Originalrechnung und Beihilfebescheid in Google Drive verknüpft sein. Du kannst den Status trotzdem direkt unten auf „Eingereicht“ setzen.'
      );
      return;
    }
    setB80Busy(true);
    setStatusNotice(null);
    try {
      const [invBlob, bhBlob] = await Promise.all([
        downloadDriveFileBlob(c.invoiceDriveFileId),
        downloadDriveFileBlob(c.beihilfeDocId),
      ]);
      const merged = await mergePdfs([invBlob, bhBlob]);
      const outName = `${todayIso()}_${c.caseId}_B80-Einreichung_${c.person}.pdf`;

      const fileObj = new File([merged], outName, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
        await navigator.share({
          title: `B80 Nachreichung ${c.caseId}`,
          text: `Originalrechnung + Beihilfebescheid für ${c.person} (${c.provider})`,
          files: [fileObj],
        });
      } else {
        const url = URL.createObjectURL(merged);
        const a = document.createElement('a');
        a.href = url;
        a.download = outName;
        a.click();
        URL.revokeObjectURL(url);
      }
      setStatusNotice(`B80-Paket „${outName}“ (Rechnung + Beihilfebescheid) erstellt!`);
    } catch (e) {
      setStatusNotice(e instanceof Error ? e.message : 'B80-Paket konnte nicht erstellt werden.');
    } finally {
      setB80Busy(false);
    }
  };

  if (selectedCase) {
    const c = selectedCase;
    const pType = normalizeProfileType(c.profileType);
    const pCfg = config.persons.find((p) => p.id === c.person);
    const reimbursed = Number((c.beihilfeAmount + c.pkvAmount + c.b80Amount).toFixed(2));
    const openDiff = Number(Math.max(0, c.totalAmount - reimbursed).toFixed(2));
    const pctTotal = c.totalAmount > 0 ? Math.min(100, Number(((reimbursed / c.totalAmount) * 100).toFixed(1))) : 0;
    const bhPct = c.totalAmount > 0 ? Number(((c.beihilfeAmount / c.totalAmount) * 100).toFixed(1)) : 0;
    const pkvPct = c.totalAmount > 0 ? Number(((c.pkvAmount / c.totalAmount) * 100).toFixed(1)) : 0;
    const b80Pct = c.totalAmount > 0 ? Number(((c.b80Amount / c.totalAmount) * 100).toFixed(1)) : 0;
    const expectedBh = Number((c.totalAmount * 0.8).toFixed(2));
    const expectedPkv = Number((c.totalAmount * (pType === 'kind_80_20_b80' ? 0.2 : 1.0)).toFixed(2));
    const bhGap = Number(Math.max(0, expectedBh - c.beihilfeAmount).toFixed(2));

    return (
      <div className="stack">
        <div className="row-between-wrap">
          <button type="button" className="btn btn-sm nowrap" onClick={() => setSelectedId(null)}>
            ← Alle Erstattungen
          </button>
          <span className="pill primary">
            {pType === 'kind_80_20_b80'
              ? 'Kind: 80\u00A0% Beihilfe · 20\u00A0% PKV · B80'
              : pType === 'pkv_100'
                ? '100\u00A0% PKV'
                : 'Eigene Einreichung'}
          </span>
        </div>

        {statusNotice && (
          <div className="alert success">
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
            <div>{statusNotice}</div>
          </div>
        )}

        <div className="card stack">
          <div className="row-between-wrap" style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0, flex: '1 1 180px' }}>
              <div className="row-wrap">
                <span className="pill primary">{pCfg?.label || c.person}</span>
                <span className="mono text-xs text-muted">{c.caseId}</span>
                {c.archived && <span className="pill success">Archiviert</span>}
              </div>
              <h1 className="page-title" style={{ fontSize: 20, marginTop: 6, overflowWrap: 'anywhere' }}>
                {c.provider}
              </h1>
              <div className="text-sm text-muted">
                {c.description} · Datum: {c.invoiceDate}
              </div>
            </div>
            <div style={{ textAlign: 'right', whiteSpace: 'nowrap', flexShrink: 0 }}>
              <div style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {fmtEur(c.totalAmount)}
              </div>
              <div className="text-xs text-muted">
                {c.archived && openDiff > 0 ? `Eigenanteil: ${fmtEur(openDiff)}` : `Offen: ${fmtEur(openDiff)}`}
              </div>
            </div>
          </div>

          <div className="stack-sm" style={{ gap: 6 }}>
            <div className="row-between-wrap text-xs">
              <span>
                Erstattet gesamt: <strong>{fmtEur(reimbursed)} ({pctTotal}&nbsp;%)</strong>
              </span>
              <span className="text-muted">
                BH {bhPct}&nbsp;% · PKV {pkvPct}&nbsp;%{pType === 'kind_80_20_b80' ? ` · B80 ${b80Pct}\u00A0%` : ''}
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-seg-bh" style={{ width: `${bhPct}%` }} />
              <div className="progress-seg-pkv" style={{ width: `${pkvPct}%` }} />
              <div className="progress-seg-b80" style={{ width: `${b80Pct}%` }} />
            </div>
          </div>
        </div>

        <div className="track-row stack-sm">
          <div className="track-header">
            <strong>0. Zahlung an Arzt / Praxis</strong>
            <span className={c.paid ? 'pill success' : 'pill danger'}>
              {c.paid ? `Bezahlt (${c.paidDate})` : `Offen (Frist ${c.dueDate || '–'})`}
            </span>
          </div>
          <div className="action-bar">
            {!c.paid ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleUpdateField(c, { paid: true, paidDate: todayIso() })}
              >
                Als heute bezahlt markieren
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleUpdateField(c, { paid: false, paidDate: '' })}
              >
                Auf offen zurücksetzen
              </button>
            )}
          </div>
        </div>

        {c.beihilfeStatus !== 'nicht_noetig' && (
          <div className="track-row stack-sm">
            <div className="track-header">
              <strong>
                1. Beihilfe ({pType === 'kind_80_20_b80' ? `Soll 80\u00A0% = ${fmtEur(expectedBh)}` : 'Eigene Einreichung'})
              </strong>
              <span className={trackPillClass(c.beihilfeStatus)}>
                {c.beihilfeStatus === 'gekuerzt'
                  ? `Gekürzt: ${fmtEur(c.beihilfeAmount)} (${bhPct}\u00A0%)`
                  : c.beihilfeStatus === 'erstattet'
                    ? `Erstattet: ${fmtEur(c.beihilfeAmount)} (${bhPct}\u00A0%)`
                    : c.beihilfeStatus === 'eingereicht'
                      ? `Eingereicht (${c.beihilfeSubmittedDate})`
                      : 'Noch nicht eingereicht'}
              </span>
            </div>

            <div className="grid-2">
              <div>
                <label className="field-label">Eingereicht am</label>
                <input
                  type="date"
                  className="input"
                  value={c.beihilfeSubmittedDate}
                  onChange={(e) =>
                    void handleUpdateField(c, {
                      beihilfeSubmittedDate: e.target.value,
                      beihilfeStatus: e.target.value && c.beihilfeStatus === 'offen' ? 'eingereicht' : c.beihilfeStatus,
                    })
                  }
                />
              </div>
              <div>
                <label className="field-label">Erstattungsbetrag Beihilfe (EUR)</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  value={c.beihilfeAmount || ''}
                  placeholder={`z. B. ${expectedBh.toFixed(2)}`}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    void handleUpdateField(c, {
                      beihilfeAmount: val,
                      beihilfeReimbursedDate: val > 0 ? c.beihilfeReimbursedDate || todayIso() : '',
                      beihilfeStatus: val > 0 ? 'erstattet' : c.beihilfeSubmittedDate ? 'eingereicht' : 'offen',
                    });
                  }}
                />
              </div>
            </div>

            <div className="action-bar">
              {c.beihilfeStatus === 'offen' && (
                <button
                  type="button"
                  className="btn btn-sage btn-sm"
                  onClick={() =>
                    void handleUpdateField(c, {
                      beihilfeStatus: 'eingereicht',
                      beihilfeSubmittedDate: todayIso(),
                    })
                  }
                >
                  Heute bei Beihilfe eingereicht
                </button>
              )}
              {pType === 'kind_80_20_b80' && c.beihilfeStatus !== 'erstattet' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void handleUpdateField(c, {
                      beihilfeStatus: 'erstattet',
                      beihilfeAmount: expectedBh,
                      beihilfeReimbursedDate: todayIso(),
                    })
                  }
                >
                  Volle 80&nbsp;% ({fmtEur(expectedBh)}) erhalten
                </button>
              )}
              {pType === 'kind_80_20_b80' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void handleUpdateField(c, {
                      beihilfeStatus: 'gekuerzt',
                      beihilfeAmount: 0,
                      beihilfeReimbursedDate: todayIso(),
                      b80Status: 'handlungsbedarf',
                    })
                  }
                >
                  Beihilfe abgelehnt (0&nbsp;€ → B80 aktivieren)
                </button>
              )}
            </div>
          </div>
        )}

        {c.pkvStatus !== 'nicht_noetig' && (
          <div className="track-row stack-sm">
            <div className="track-header">
              <strong>
                2. PKV Basis (Soll {pType === 'kind_80_20_b80' ? '20\u00A0%' : '100\u00A0%'} = {fmtEur(expectedPkv)})
              </strong>
              <span className={trackPillClass(c.pkvStatus)}>
                {c.pkvStatus === 'erstattet'
                  ? `Erstattet: ${fmtEur(c.pkvAmount)} (${pkvPct}\u00A0%)`
                  : c.pkvStatus === 'eingereicht'
                    ? `Eingereicht (${c.pkvSubmittedDate})`
                    : 'Noch nicht eingereicht'}
              </span>
            </div>

            <div className="grid-2">
              <div>
                <label className="field-label">Eingereicht am</label>
                <input
                  type="date"
                  className="input"
                  value={c.pkvSubmittedDate}
                  onChange={(e) =>
                    void handleUpdateField(c, {
                      pkvSubmittedDate: e.target.value,
                      pkvStatus: e.target.value && c.pkvStatus === 'offen' ? 'eingereicht' : c.pkvStatus,
                    })
                  }
                />
              </div>
              <div>
                <label className="field-label">Erstattungsbetrag PKV (EUR)</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  value={c.pkvAmount || ''}
                  placeholder={`z. B. ${expectedPkv.toFixed(2)}`}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    void handleUpdateField(c, {
                      pkvAmount: val,
                      pkvReimbursedDate: val > 0 ? c.pkvReimbursedDate || todayIso() : '',
                      pkvStatus: val > 0 ? 'erstattet' : c.pkvSubmittedDate ? 'eingereicht' : 'offen',
                    });
                  }}
                />
              </div>
            </div>

            <div className="action-bar">
              {c.pkvStatus === 'offen' && (
                <button
                  type="button"
                  className="btn btn-sage btn-sm"
                  onClick={() =>
                    void handleUpdateField(c, {
                      pkvStatus: 'eingereicht',
                      pkvSubmittedDate: todayIso(),
                    })
                  }
                >
                  Heute bei PKV eingereicht
                </button>
              )}
              {c.pkvStatus !== 'erstattet' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void handleUpdateField(c, {
                      pkvStatus: 'erstattet',
                      pkvAmount: expectedPkv,
                      pkvReimbursedDate: todayIso(),
                    })
                  }
                >
                  Soll-Erstattung ({fmtEur(expectedPkv)}) erhalten
                </button>
              )}
            </div>
          </div>
        )}

        {pType === 'kind_80_20_b80' && (
          <div className={`track-row stack-sm${c.b80Status === 'handlungsbedarf' ? ' highlight-warn' : ''}`}>
            <div className="track-header">
              <strong>3. Zusatzversicherung B80 (Beihilfeergänzung)</strong>
              <span className={trackPillClass(c.b80Status)}>
                {c.b80Status === 'handlungsbedarf'
                  ? `Handlungsbedarf: ${fmtEur(bhGap)} nachreichen!`
                  : c.b80Status === 'eingereicht'
                    ? `Eingereicht (${c.b80SubmittedDate})`
                    : c.b80Status === 'erstattet'
                      ? `Erstattet: ${fmtEur(c.b80Amount)} (${b80Pct}\u00A0%)`
                      : 'Aktuell nicht nötig'}
              </span>
            </div>

            {c.b80Status === 'handlungsbedarf' && (
              <div className="text-sm" style={{ color: 'var(--warning)', fontWeight: 500 }}>
                Die Beihilfe hat nur {fmtEur(c.beihilfeAmount)} ({bhPct}&nbsp;%) statt 80&nbsp;% ({fmtEur(expectedBh)}) erstattet. Die Differenz von <strong>{fmtEur(bhGap)}</strong> kann jetzt mit dem Beihilfebescheid bei B80 nachgereicht werden.
              </div>
            )}

            <div className="grid-2">
              <div>
                <label className="field-label">Bei B80 eingereicht am</label>
                <input
                  type="date"
                  className="input"
                  value={c.b80SubmittedDate}
                  onChange={(e) =>
                    void handleUpdateField(c, {
                      b80SubmittedDate: e.target.value,
                      b80Status: e.target.value ? 'eingereicht' : c.b80Status,
                    })
                  }
                />
              </div>
              <div>
                <label className="field-label">B80 Erstattungsbetrag (EUR)</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  value={c.b80Amount || ''}
                  placeholder={`z. B. ${bhGap.toFixed(2)}`}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    void handleUpdateField(c, {
                      b80Amount: val,
                      b80ReimbursedDate: val > 0 ? c.b80ReimbursedDate || todayIso() : '',
                      b80Status: val > 0 ? 'erstattet' : c.b80SubmittedDate ? 'eingereicht' : 'handlungsbedarf',
                    });
                  }}
                />
              </div>
            </div>

            <div className="action-bar">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={b80Busy}
                onClick={() => void handleBuildB80Package(c)}
              >
                <Share2 size={14} />
                {b80Busy ? 'Bündele PDFs...' : 'B80-Paket (Rechnung + Bescheid) teilen'}
              </button>
              <button
                type="button"
                className="btn btn-sage btn-sm"
                onClick={() =>
                  void handleUpdateField(c, {
                    b80Status: 'eingereicht',
                    b80SubmittedDate: todayIso(),
                  })
                }
              >
                Heute bei B80 eingereicht
              </button>
            </div>
          </div>
        )}

        {!c.archived && (
          <div className="card responsive-card-row">
            <div className="text-sm text-muted grow-text">
              Alle Spuren geklärt? Verschiebt die PDF automatisch nach{' '}
              <span className="mono">{pCfg?.archivePath || 'Rechnungen_Archiv'}</span>.
            </div>
            <button
              type="button"
              className="btn btn-primary mobile-full-btn"
              onClick={() => handleArchiveCase(c)}
            >
              <Archive size={16} />
              Fall abschließen
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">PKV &amp; Beihilfe</h1>
          <p className="page-subtitle">
            Alle Rechnungen &amp; Erstattungen (100&nbsp;% PKV, Beihilfe &amp; Kinder 80/20/B80) im Blick.
          </p>
        </div>
        <div className="row-wrap">
          {sheetUrl && (
            <a href={sheetUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
              Google Sheet <ExternalLink size={14} />
            </a>
          )}
          {isConnected && (
            <button type="button" className="btn btn-sm" disabled={syncing} onClick={() => void onSyncSheet()}>
              <RefreshCw size={14} />
              {syncing ? 'Lädt...' : 'Sync'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowNewForm((v) => !v)}
          >
            <Plus size={15} />
            Rechnung eintragen
          </button>
        </div>
      </div>

      {!isConnected && (
        <div className="card responsive-card-row">
          <div className="text-sm grow-text">
            <strong>Mit Google verbinden</strong>, damit dein Status automatisch im gemeinsamen Google Sheet (<span className="mono">06_Gesundheit/00_PKV_Beihilfe_Uebersicht</span>) auf allen Geräten synchronisiert wird.
          </div>
          <GoogleAuthorizeButton onClick={onConnect} label="Google Sheet verbinden" />
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-box">
          <div className="kpi-label">Ausgelegt</div>
          <div className="kpi-value">{fmtEur(kpis.ausgelegt)}</div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Erstattet</div>
          <div className="kpi-value" style={{ color: 'var(--success)' }}>
            {fmtEur(kpis.erstattet)}
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Noch offen</div>
          <div className="kpi-value" style={{ color: 'var(--warning)' }}>
            {fmtEur(kpis.offen)}
          </div>
        </div>
        <div className="kpi-box">
          <div className="kpi-label">Überfällig (&gt;30 T.)</div>
          <div className="kpi-value" style={{ color: kpis.ueberfaellig > 0 ? 'var(--danger)' : 'var(--ink)' }}>
            {kpis.ueberfaellig}
          </div>
        </div>
      </div>

      {showNewForm && (
        <form className="card stack" onSubmit={(e) => void handleCreateManualCase(e)}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Neue Arztrechnung im Cockpit anlegen
          </h2>
          <div className="grid-2">
            <div>
              <label className="field-label">Person</label>
              <select
                className="select"
                value={newPerson}
                onChange={(e) => setNewPerson(e.target.value)}
              >
                {config.persons.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Behandler / Praxis</label>
              <input
                type="text"
                className="input"
                required
                placeholder="z. B. Kinderarztpraxis"
                value={newProvider}
                onChange={(e) => setNewProvider(e.target.value)}
              />
            </div>
          </div>
          <div className="grid-2">
            <div>
              <label className="field-label">Rechnungsdatum</label>
              <input
                type="date"
                className="input"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label">Rechnungsbetrag (EUR)</label>
              <input
                type="text"
                inputMode="decimal"
                className="input"
                required
                placeholder="z. B. 150,00"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="field-label">Leistung / Kurzbeschreibung (optional)</label>
            <input
              type="text"
              className="input"
              placeholder="z. B. Osteopathie & Impfung"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
          </div>
          <div className="action-bar" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-sm" onClick={() => setShowNewForm(false)}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              Fall anlegen
            </button>
          </div>
        </form>
      )}

      <div className="stack-sm">
        <div className="row-wrap">
          <button
            type="button"
            className={`chip${personFilter === 'Alle' ? ' active' : ''}`}
            onClick={() => setPersonFilter('Alle')}
          >
            Alle
          </button>
          {config.persons.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`chip${personFilter === p.id ? ' active' : ''}`}
              onClick={() => setPersonFilter(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="row-wrap">
          {(
            [
              ['Alle', 'Alle'],
              ['handeln', 'Handlungsbedarf'],
              ['wartet', 'Warte auf Geld'],
              ['fertig', 'Abgeschlossen'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`chip${statusFilter === key ? ' active' : ''}`}
              onClick={() => setStatusFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filteredCases.length === 0 ? (
        <div className="card stack-sm" style={{ textAlign: 'center', padding: '32px 18px' }}>
          <FileStack size={28} style={{ margin: '0 auto', color: 'var(--ink-faint)' }} />
          <div style={{ fontWeight: 700 }}>Noch keine Erstattungsfälle in dieser Ansicht</div>
          <p className="text-sm text-muted" style={{ margin: 0 }}>
            Scanne eine Arztrechnung unter „Erfassen“ oder lege oben rechts einen Fall manuell an. Nach dem Verbinden werden alle Zeilen aus <span className="mono">00_PKV_Beihilfe_Uebersicht</span> automatisch geladen.
          </p>
        </div>
      ) : (
        <div className="stack-sm">
          {filteredCases.map((c) => {
            const pType = normalizeProfileType(c.profileType);
            const reimb = c.beihilfeAmount + c.pkvAmount + c.b80Amount;
            const waitDays = Math.max(
              c.beihilfeStatus === 'eingereicht' ? daysSince(c.beihilfeSubmittedDate) : 0,
              c.pkvStatus === 'eingereicht' ? daysSince(c.pkvSubmittedDate) : 0,
              c.b80Status === 'eingereicht' ? daysSince(c.b80SubmittedDate) : 0
            );
            return (
              <div
                key={c.caseId}
                className="card stack-sm"
                style={{ cursor: 'pointer' }}
                onClick={() => setSelectedId(c.caseId)}
              >
                <div className="row-between-wrap" style={{ alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                    <div className="row-wrap">
                      <span className="pill primary">{c.person}</span>
                      <strong style={{ overflowWrap: 'anywhere' }}>{c.provider}</strong>
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: 3 }}>
                      {c.invoiceDate} · <span className="mono">{c.caseId}</span> · {c.description}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', whiteSpace: 'nowrap', flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {fmtEur(c.totalAmount)}
                    </div>
                    <div className="text-xs text-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      zurück: {fmtEur(reimb)}
                    </div>
                  </div>
                </div>

                {c.b80Status === 'handlungsbedarf' && (
                  <div className="row text-xs" style={{ color: 'var(--warning)', fontWeight: 700 }}>
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    <span>Beihilfe gekürzt → B80-Zusatzversicherung nachreichen!</span>
                  </div>
                )}

                {waitDays >= 30 && !c.archived && (
                  <div className="row text-xs" style={{ color: 'var(--danger)', fontWeight: 700 }}>
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    <span>Seit {waitDays} Tagen ohne Rückmeldung!</span>
                  </div>
                )}

                <div className="row-wrap">
                  <span className={c.paid ? 'pill success' : 'pill danger'}>
                    {c.paid ? 'Bezahlt' : 'Zahlung offen'}
                  </span>
                  {c.beihilfeStatus !== 'nicht_noetig' && (
                    <span className={trackPillClass(c.beihilfeStatus)}>Beihilfe: {c.beihilfeStatus}</span>
                  )}
                  {c.pkvStatus !== 'nicht_noetig' && (
                    <span className={trackPillClass(c.pkvStatus)}>PKV: {c.pkvStatus}</span>
                  )}
                  {pType === 'kind_80_20_b80' && c.b80Status !== 'nicht_noetig' && (
                    <span className={trackPillClass(c.b80Status)}>
                      B80: {c.b80Status === 'handlungsbedarf' ? 'Fällig!' : c.b80Status}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
