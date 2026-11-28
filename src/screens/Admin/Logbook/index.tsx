import { useState } from 'react'
import { format, formatDistanceStrict } from 'date-fns'
import { nb } from 'date-fns/locale'
import { useSessionHistory, useDeleteSession } from '@/hooks/useSessions'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { api } from '@/lib/api'
import type { SessionRower, SessionWithDetails } from '@/types'

/** "1. Ola, 2. Kari" — med sitteplass når den er registrert. */
function rowersLabel(members: SessionRower[], separator = ', '): string {
  return members
    .map(m => (m.seat_number != null ? `${m.seat_number}. ${m.name}` : m.name))
    .join(separator)
}

function exportCSV(sessions: SessionWithDetails[]) {
  const headers = [
    'Dato', 'Starttid', 'Sluttid', 'Distanse (km)', 'Varighet (min)',
    'Båt', 'Roere', 'Rute', 'Coachet', 'Hendelse', 'Kommentar',
  ]
  const rows = sessions.map(s => [
    format(new Date(s.start_time), 'dd.MM.yyyy'),
    format(new Date(s.start_time), 'HH:mm'),
    s.end_time ? format(new Date(s.end_time), 'HH:mm') : '',
    s.distance_km != null ? String(s.distance_km) : '',
    s.end_time
      ? String(Math.round((new Date(s.end_time).getTime() - new Date(s.start_time).getTime()) / 60000))
      : '',
    s.boat?.name ?? '',
    rowersLabel(s.members, '; '),
    s.route?.name ?? '',
    s.has_been_coached ? 'Ja' : 'Nei',
    s.incident?.description ?? '',
    s.comment ?? '',
  ])

  const csv = [headers, ...rows]
    .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n')

  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `baatlogg-${format(new Date(), 'yyyy-MM-dd')}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function SessionDetail({
  session: s,
  onClose,
  onDelete,
  deleting,
}: {
  session: SessionWithDetails
  onClose: () => void
  onDelete: () => void
  deleting: boolean
}) {
  const duration = s.end_time
    ? formatDistanceStrict(new Date(s.start_time), new Date(s.end_time), { locale: nb })
    : null

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Tur — ${s.boat?.name ?? '—'}`}
      size="sm"
      footer={
        <>
          <Button variant="danger" onClick={onDelete} loading={deleting} className="mr-auto">
            Slett tur
          </Button>
          <Button variant="secondary" onClick={onClose}>Lukk</Button>
        </>
      }
    >
      <dl className="space-y-3 text-sm">
        <Row label="Dato">
          {format(new Date(s.start_time), 'dd. MMMM yyyy', { locale: nb })}
        </Row>
        <Row label="Starttid">
          {format(new Date(s.start_time), 'HH:mm', { locale: nb })}
        </Row>
        <Row label="Sluttid">
          {s.end_time ? format(new Date(s.end_time), 'HH:mm', { locale: nb }) : '—'}
        </Row>
        {duration && <Row label="Varighet">{duration}</Row>}
        <Row label="Båt">{s.boat?.name ?? '—'}</Row>
        <Row label="Roere">
          {s.members.length > 0 ? rowersLabel(s.members) : '—'}
        </Row>
        {s.route && <Row label="Rute">{s.route.name}{s.route.distance_km ? ` (${s.route.distance_km} km)` : ''}</Row>}
        <Row label="Distanse">
          {s.distance_km != null ? `${s.distance_km} km` : '—'}
        </Row>
        <Row label="Coachet">{s.has_been_coached ? 'Ja' : 'Nei'}</Row>
        {s.comment && <Row label="Kommentar">{s.comment}</Row>}
        {s.incident && (
          <div className="pt-2 border-t border-gray-100">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-600 mb-1">Hendelse</p>
            <p className="text-gray-700">{s.incident.description}</p>
          </div>
        )}
      </dl>
    </Modal>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="text-gray-500 w-28 shrink-0">{label}</dt>
      <dd className="font-medium text-gray-900">{children}</dd>
    </div>
  )
}

export function LogbookAdmin() {
  const [search, setSearch] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  // Med datofilter henter serveren alle turer i perioden; uten filter de 200 siste.
  const { data: sessions = [], isLoading } = useSessionHistory({ from: fromDate, to: toDate })
  const deleteSession = useDeleteSession()
  const { toast } = useToast()
  const [selected, setSelected] = useState<SessionWithDetails | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<SessionWithDetails | null>(null)
  const [exporting, setExporting] = useState(false)

  async function handleDelete(s: SessionWithDetails) {
    try {
      await deleteSession.mutateAsync(s.id)
      toast('Tur slettet')
      setConfirmDelete(null)
      setSelected(null)
    } catch {
      toast('Kunne ikke slette turen', 'error')
    }
  }

  const matches = (s: SessionWithDetails) => {
    const text = [
      s.boat?.name,
      s.route?.name,
      s.comment,
      s.incident?.description,
      ...s.members.map(m => m.name),
    ].join(' ').toLowerCase()
    const matchSearch = !search || text.includes(search.toLowerCase())
    const matchFrom = !fromDate || new Date(s.start_time) >= new Date(fromDate)
    const matchTo   = !toDate   || new Date(s.start_time) <= new Date(toDate + 'T23:59:59')
    return matchSearch && matchFrom && matchTo
  }

  const filtered = sessions.filter(matches)

  // Visningen viser de siste 200 (eller alle i valgt periode); eksporten henter
  // ALLE turer fra serveren og bruker de samme filtrene.
  async function handleExport() {
    setExporting(true)
    try {
      const all = await api.get<SessionWithDetails[]>('/sessions/export')
      const rows = all.filter(matches)
      if (rows.length === 0) {
        toast('Ingen turer å eksportere', 'error')
        return
      }
      exportCSV(rows)
      toast(`Eksporterte ${rows.length} turer`)
    } catch {
      toast('Kunne ikke hente turer for eksport', 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">Loggbok</h1>
        <Button variant="secondary" onClick={handleExport} disabled={exporting}>
          {exporting ? 'Henter turer…' : 'Last ned CSV (alle turer)'}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex gap-3 flex-wrap">
        <Input
          className="flex-1 min-w-48"
          placeholder="Søk etter båt, roer, rute..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <Input
          type="date"
          label=""
          placeholder="Fra dato"
          value={fromDate}
          onChange={e => setFromDate(e.target.value)}
          className="w-44"
        />
        <Input
          type="date"
          label=""
          placeholder="Til dato"
          value={toDate}
          onChange={e => setToDate(e.target.value)}
          className="w-44"
        />
      </div>

      {isLoading ? (
        <p className="text-gray-400 text-sm">Laster...</p>
      ) : filtered.length === 0 ? (
        <p className="text-gray-400 text-sm text-center py-8">Ingen turer funnet.</p>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3">Dato / Tid</th>
                  <th className="text-left px-4 py-3">Båt</th>
                  <th className="text-left px-4 py-3">Roere</th>
                  <th className="text-left px-4 py-3">Distanse</th>
                  <th className="text-left px-4 py-3">Varighet</th>
                  <th className="text-left px-4 py-3">Flagg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map(s => (
                  <tr
                    key={s.id}
                    onClick={() => setSelected(s)}
                    className="hover:bg-blue-50 cursor-pointer"
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <p className="font-medium">{format(new Date(s.start_time), 'dd.MM.yyyy')}</p>
                      <p className="text-gray-500">
                        {format(new Date(s.start_time), 'HH:mm', { locale: nb })}
                        {s.end_time && ` – ${format(new Date(s.end_time), 'HH:mm', { locale: nb })}`}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-medium">{s.boat?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-700">
                      {rowersLabel(s.members) || '—'}
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {s.distance_km != null ? `${s.distance_km} km` : '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-gray-600">
                      {s.end_time
                        ? formatDistanceStrict(new Date(s.start_time), new Date(s.end_time), { locale: nb })
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1 flex-wrap">
                        {s.has_been_coached && <Badge variant="info" size="sm">Coachet</Badge>}
                        {s.incident && <Badge variant="warning" size="sm">Hendelse</Badge>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selected && (
        <SessionDetail
          session={selected}
          onClose={() => setSelected(null)}
          onDelete={() => setConfirmDelete(selected)}
          deleting={deleteSession.isPending && confirmDelete?.id === selected.id}
        />
      )}

      {confirmDelete && (
        <Modal
          isOpen
          onClose={() => setConfirmDelete(null)}
          title="Slette tur?"
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmDelete(null)}>Avbryt</Button>
              <Button
                variant="danger"
                loading={deleteSession.isPending}
                onClick={() => handleDelete(confirmDelete)}
              >
                Slett tur
              </Button>
            </>
          }
        >
          <p className="text-sm text-gray-700">
            Vil du slette turen med{' '}
            <span className="font-medium">{confirmDelete.boat?.name ?? 'ukjent båt'}</span>
            {' '}den {format(new Date(confirmDelete.start_time), 'dd.MM.yyyy', { locale: nb })}?
            Dette kan ikke angres.
          </p>
        </Modal>
      )}
    </div>
  )
}
