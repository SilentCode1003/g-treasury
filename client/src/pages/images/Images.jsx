import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FileDown, Image as ImageIcon, Pencil, X } from 'lucide-react'
import jsPDF from 'jspdf'
import Layout from '../components/Layout'
import DynamicTable from '../components/DynamicTable'
import LoadingOverlay from '../components/LoadingOverlay'
import { apiClient } from '../../api/axios'

const formatSubmissionDate = (date) => {
  if (typeof date !== 'string' || !date) return 'Date unavailable'

  const parsedDate = new Date(date.replace(' ', 'T'))
  if (Number.isNaN(parsedDate.getTime())) return date

  return parsedDate.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

const getDateTimestamp = (date) => {
  if (typeof date !== 'string' || !date) return 0

  const timestamp = Date.parse(date.replace(' ', 'T'))
  return Number.isNaN(timestamp) ? 0 : timestamp
}

const getTicketStoreDetails = (ticket) => {
  const storeNo = String(ticket.customer?.store_no || '—')
  const storeName = ticket.customer?.store_name || 'Unknown store'

  return { key: `${storeNo}:${storeName}`, storeNo, storeName }
}

const getTicketRowId = (ticket, index) => {
  const { key } = getTicketStoreDetails(ticket)
  return `${key}:${ticket.ticket_id || index}`
}

const getTicketCreatorNames = (ticket) => {
  const submissions = Array.isArray(ticket.form_submissions) ? ticket.form_submissions : []
  const creatorNames = []

  submissions.forEach((submission) => {
    const creatorName =
      typeof submission?.create_by === 'string' ? submission.create_by.trim() : ''

    if (
      creatorName &&
      !creatorNames.some(
        (existingName) => existingName.toLowerCase() === creatorName.toLowerCase(),
      )
    ) {
      creatorNames.push(creatorName)
    }
  })

  return creatorNames
}

const getTicketDate = (ticket) => {
  const submissions = Array.isArray(ticket.form_submissions) ? ticket.form_submissions : []
  const submissionDates = submissions
    .map((submission) => submission?.created_at)
    .filter((date) => typeof date === 'string' && date)
  const latestSubmissionDate = submissionDates.reduce(
    (latestDate, date) =>
      getDateTimestamp(date) > getDateTimestamp(latestDate) ? date : latestDate,
    '',
  )

  return latestSubmissionDate || ticket.created_at || ''
}

const normalizeImages = (images) => {
  if (Array.isArray(images)) {
    return images.filter((image) => typeof image === 'string' && image.length > 0)
  }
  return typeof images === 'string' && images.length > 0 ? [images] : []
}

const getTicketImages = (ticket) =>
  (Array.isArray(ticket.form_submissions) ? ticket.form_submissions : []).flatMap(
    (submission, submissionIndex) => {
      const responses = submission?.responses || {}
      const submissionKey = submission?.id || submissionIndex
      const createdBy =
        typeof submission?.create_by === 'string' ? submission.create_by.trim() : ''
      const createdAt =
        typeof submission?.created_at === 'string' ? submission.created_at : ''

      return [
        ...normalizeImages(responses.proo_of_work ?? responses.proof_of_work).map((src, index) => ({
          src,
          label: 'Proof of work',
          submissionKey,
          createdBy,
          createdAt,
          index,
        })),
        ...normalizeImages(responses.receipts).map((src, index) => ({
          src,
          label: 'Receipt',
          submissionKey,
          createdBy,
          createdAt,
          index,
        })),
      ]
    },
  )

const groupTicketsByStore = (tickets) => {
  const stores = new Map()

  tickets.forEach((ticket) => {
    const { key, storeNo, storeName } = getTicketStoreDetails(ticket)

    if (!stores.has(key)) {
      stores.set(key, {
        key,
        storeNo,
        storeName,
        creatorNames: [],
        images: [],
      })
    }

    const store = stores.get(key)
    getTicketCreatorNames(ticket).forEach((creatorName) => {
      if (
        !store.creatorNames.some(
          (existingName) => existingName.toLowerCase() === creatorName.toLowerCase(),
        )
      ) {
        store.creatorNames.push(creatorName)
      }
    })
    store.images.push(
      ...getTicketImages(ticket).map((image) => ({
        ...image,
        ticketId: ticket.ticket_id,
      })),
    )
  })

  return Array.from(stores.values())
}

const groupImagesByCreator = (images, creatorNames = []) => {
  const groups = new Map()
  const getGroup = (creatorName) => {
    const name = creatorName || 'Unknown'
    const key = name.toLocaleLowerCase()

    if (!groups.has(key)) {
      groups.set(key, { key, creatorName: name, images: [] })
    }

    return groups.get(key)
  }

  creatorNames.forEach((creatorName) => getGroup(creatorName))
  images.forEach((image) => {
    getGroup(image.createdBy).images.push(image)
  })

  return Array.from(groups.values())
}

const cropImageToSquare = (src, maxOutputSize) =>
  new Promise((resolve, reject) => {
    const source = new Image()

    source.onload = () => {
      try {
        const cropSize = Math.min(source.naturalWidth, source.naturalHeight)
        if (!cropSize) {
          throw new Error('The report image has invalid dimensions.')
        }

        const outputSize = Math.min(cropSize, maxOutputSize)
        const canvas = document.createElement('canvas')
        canvas.width = outputSize
        canvas.height = outputSize
        const context = canvas.getContext('2d')
        if (!context) {
          throw new Error('Unable to prepare a report image for PDF export.')
        }

        context.drawImage(
          source,
          (source.naturalWidth - cropSize) / 2,
          (source.naturalHeight - cropSize) / 2,
          cropSize,
          cropSize,
          0,
          0,
          outputSize,
          outputSize,
        )
        const outputType = src.startsWith('data:image/png') ? 'image/png' : 'image/jpeg'
        resolve(canvas.toDataURL(outputType, 0.92))
      } catch (error) {
        reject(error)
      }
    }

    source.onerror = () => reject(new Error('Unable to load a report image for PDF export.'))
    source.src = src
  })

const exportStoresToPdf = async (stores, fromDate, toDate) => {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 28
  const contentTop = 54
  const contentWidth = pageWidth - margin * 2
  const contentHeight = pageHeight - contentTop - margin
  const gap = 8

  for (const [storeIndex, store] of stores.entries()) {
    if (storeIndex > 0) {
      doc.addPage('a4', 'landscape')
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(24)
    doc.text(`${store.storeNo} ${store.storeName}`, pageWidth / 2, 34, {
      align: 'center',
      maxWidth: contentWidth,
    })

    if (store.images.length === 0) {
      doc.setFontSize(12)
      doc.text('No report images available', pageWidth / 2, contentTop + 40, {
        align: 'center',
      })
      continue
    }

    let columns = 1
    let rows = store.images.length
    let cellSize = Math.min(contentWidth, (contentHeight - gap * (rows - 1)) / rows)

    for (let candidateColumns = 2; candidateColumns <= store.images.length; candidateColumns += 1) {
      const candidateRows = Math.ceil(store.images.length / candidateColumns)
      const candidateSize = Math.min(
        (contentWidth - gap * (candidateColumns - 1)) / candidateColumns,
        (contentHeight - gap * (candidateRows - 1)) / candidateRows,
      )

      if (candidateSize > cellSize) {
        columns = candidateColumns
        rows = candidateRows
        cellSize = candidateSize
      }
    }

    if (store.images.length <= 3) {
      cellSize = Math.min(cellSize, 240)
    }

    const gridWidth = columns * cellSize + gap * (columns - 1)
    const gridHeight = rows * cellSize + gap * (rows - 1)
    const gridX = (pageWidth - gridWidth) / 2
    const gridY = contentTop + (contentHeight - gridHeight) / 2

    for (const [imageIndex, image] of store.images.entries()) {
      const column = imageIndex % columns
      const row = Math.floor(imageIndex / columns)
      const cellX = gridX + column * (cellSize + gap)
      const cellY = gridY + row * (cellSize + gap)
      const croppedImage = await cropImageToSquare(image.src, Math.ceil(cellSize * 3))
      const properties = doc.getImageProperties(croppedImage)
      doc.addImage(
        croppedImage,
        properties.fileType,
        cellX,
        cellY,
        cellSize,
        cellSize,
        undefined,
        'FAST',
      )
    }
  }

  doc.save(`report-images-${fromDate}-to-${toDate}.pdf`)
}

export default function Images() {
  const [reportForms, setReportForms] = useState([])
  const [selectedFormIds, setSelectedFormIds] = useState([])
  const [reportFormsLoading, setReportFormsLoading] = useState(true)
  const [reportFormsError, setReportFormsError] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [tickets, setTickets] = useState([])
  const [selectedTicketKeys, setSelectedTicketKeys] = useState([])
  const [storeNameOverrides, setStoreNameOverrides] = useState({})
  const [editingStoreKey, setEditingStoreKey] = useState(null)
  const [storeNameDraft, setStoreNameDraft] = useState('')
  const [viewingTicketKey, setViewingTicketKey] = useState(null)
  const [reportLoading, setReportLoading] = useState(false)
  const [pdfExportLoading, setPdfExportLoading] = useState(false)
  const [reportError, setReportError] = useState('')
  const [hasSearched, setHasSearched] = useState(false)
  const [selectedImage, setSelectedImage] = useState(null)
  const [pdfExportError, setPdfExportError] = useState('')
  const reportFormsDropdownRef = useRef(null)
  const handleNavigate = () => {}

  useEffect(() => {
    let active = true

    const loadReportForms = async () => {
      try {
        const response = await apiClient.get('/report/forms')
        const forms = response.data?.data?.forms

        if (!Array.isArray(forms)) {
          throw new Error('The report service returned an invalid forms response.')
        }

        if (active) {
          setReportForms(forms)
          setReportFormsError('')
        }
      } catch (error) {
        if (active) {
          setReportFormsError(
            error.response?.data?.message || 'Unable to load report forms at the moment.',
          )
        }
      } finally {
        if (active) {
          setReportFormsLoading(false)
        }
      }
    }

    loadReportForms()

    return () => {
      active = false
    }
  }, [])

  const invalidRange = fromDate && toDate && fromDate > toDate
  const storeGroups = useMemo(
    () =>
      groupTicketsByStore(tickets).map((store) => ({
        ...store,
        storeName: storeNameOverrides[store.key] ?? store.storeName,
      })),
    [tickets, storeNameOverrides],
  )
  const ticketRows = useMemo(
    () =>
      tickets
        .map((ticket, index) => {
          const { key, storeNo, storeName } = getTicketStoreDetails(ticket)
          const ticketId = ticket.ticket_id || `Ticket ${index + 1}`
          const images = getTicketImages(ticket).map((image) => ({
            ...image,
            ticketId,
          }))
          const creatorNames = getTicketCreatorNames(ticket)

          return {
            id: getTicketRowId(ticket, index),
            key,
            storeNo,
            storeName: storeNameOverrides[key] ?? storeName,
            ticketId,
            date: getTicketDate(ticket),
            creatorNames,
            createdBy: creatorNames.join(', '),
            selected: selectedTicketKeys.includes(getTicketRowId(ticket, index)),
            images,
            imageCount: images.length,
          }
        }),
    [tickets, storeNameOverrides, selectedTicketKeys],
  )
  const selectedTickets = useMemo(
    () => ticketRows.filter((ticket) => selectedTicketKeys.includes(ticket.id)),
    [ticketRows, selectedTicketKeys],
  )
  const selectedPdfStores = useMemo(() => {
    const stores = new Map()

    selectedTickets.forEach((ticket) => {
      if (!stores.has(ticket.key)) {
        stores.set(ticket.key, {
          key: ticket.key,
          storeNo: ticket.storeNo,
          storeName: ticket.storeName,
          images: [],
        })
      }

      stores.get(ticket.key).images.push(...ticket.images)
    })

    return Array.from(stores.values())
  }, [selectedTickets])
  const allTicketsSelected =
    ticketRows.length > 0 && selectedTickets.length === ticketRows.length
  const viewingTicket = ticketRows.find((ticket) => ticket.id === viewingTicketKey)
  const imageCount = storeGroups.reduce((count, store) => count + store.images.length, 0)

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (selectedImage) {
          setSelectedImage(null)
        } else if (viewingTicketKey) {
          setViewingTicketKey(null)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedImage, viewingTicketKey])

  useEffect(() => {
    const handlePointerDown = (event) => {
      const dropdown = reportFormsDropdownRef.current
      if (dropdown && !dropdown.contains(event.target)) {
        dropdown.open = false
      }
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && reportFormsDropdownRef.current?.open) {
        reportFormsDropdownRef.current.open = false
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const handleStoreNameSave = (store) => {
    const storeName = storeNameDraft.trim()
    if (!storeName) return

    setStoreNameOverrides((currentOverrides) => ({
      ...currentOverrides,
      [store.key]: storeName,
    }))
    setEditingStoreKey(null)
    setStoreNameDraft('')
  }

  const handleStoreNameCancel = () => {
    setEditingStoreKey(null)
    setStoreNameDraft('')
  }

  const handleReportSearch = async (event) => {
    event.preventDefault()
    if (selectedFormIds.length === 0 || !fromDate || !toDate || invalidRange) return

    setReportLoading(true)
    setReportError('')
    setHasSearched(true)
    setStoreNameOverrides({})
    setEditingStoreKey(null)
    setStoreNameDraft('')
    setSelectedTicketKeys([])
    setViewingTicketKey(null)
    setSelectedImage(null)

    try {
      const reports = await Promise.all(
        selectedFormIds.map(async (formId) => {
          const response = await apiClient.get('/report/by-form', {
            params: {
              date_from: fromDate,
              date_to: toDate,
              form_id: formId,
            },
          })
          const reportTickets = response.data?.data?.tickets

          if (!Array.isArray(reportTickets)) {
            throw new Error('The report service returned an invalid ticket response.')
          }

          return { formId, tickets: reportTickets }
        }),
      )
      const ticketsById = new Map()

      reports.forEach(({ formId, tickets: reportTickets }) => {
        reportTickets.forEach((ticket, ticketIndex) => {
          const ticketKey = ticket.ticket_id || `${formId}:${ticketIndex}`
          const existingTicket = ticketsById.get(ticketKey)

          if (!existingTicket) {
            ticketsById.set(ticketKey, ticket)
            return
          }

          const existingSubmissions = Array.isArray(existingTicket.form_submissions)
            ? existingTicket.form_submissions
            : []
          const ticketSubmissions = Array.isArray(ticket.form_submissions)
            ? ticket.form_submissions
            : []
          const submissionsById = new Map()
          const submissions = [...existingSubmissions, ...ticketSubmissions]
          submissions.forEach((submission, submissionIndex) => {
            const submissionKey =
              submission.id ??
              `${submission.form_id ?? formId}:${submission.created_at ?? ''}:${submissionIndex}`
            submissionsById.set(submissionKey, submission)
          })

          ticketsById.set(ticketKey, {
            ...existingTicket,
            ...ticket,
            form_submissions: Array.from(submissionsById.values()),
          })
        })
      })

      const reportResults = Array.from(ticketsById.values())
      setTickets(reportResults)
      setSelectedTicketKeys([])
    } catch (error) {
      setTickets([])
      setSelectedTicketKeys([])
      setReportError(error.response?.data?.message || 'Unable to load report images.')
    } finally {
      setReportLoading(false)
    }
  }

  const handleExportPdf = async () => {
    setPdfExportError('')
    setPdfExportLoading(true)
    try {
      await exportStoresToPdf(selectedPdfStores, fromDate, toDate)
    } catch (error) {
      console.error('Report images PDF export failed:', error)
      setPdfExportError('Unable to export the report images to PDF.')
    } finally {
      setPdfExportLoading(false)
    }
  }

  const ticketColumns = [
    {
      header: 'Select',
      key: 'selected',
      align: 'center',
      noWrap: true,
      renderHeader: () => (
        <label className="flex cursor-pointer items-center justify-center gap-2">
          <input
            type="checkbox"
            checked={allTicketsSelected}
            onChange={() =>
              setSelectedTicketKeys(
                allTicketsSelected ? [] : ticketRows.map((ticket) => ticket.id),
              )
            }
            disabled={reportLoading || pdfExportLoading}
            aria-label="Select all tickets for PDF export"
            className="h-4 w-4 rounded border-gray-300 accent-black focus:ring-white"
          />
        </label>
      ),
      render: (store) => (
        <input
          type="checkbox"
          checked={store.selected}
          disabled={reportLoading || pdfExportLoading}
          aria-label={`Include ticket ${store.ticketId} in PDF export`}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            const isSelected = event.target.checked
            setSelectedTicketKeys((currentKeys) => {
              if (!isSelected) {
                return currentKeys.filter((key) => key !== store.id)
              }

              return currentKeys.includes(store.id) ? currentKeys : [...currentKeys, store.id]
            })
          }}
          className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-600"
        />
      ),
    },
    {
      header: 'Store No',
      key: 'storeNo',
      align: 'center',
      noWrap: true,
    },
    {
      header: 'Store Name',
      key: 'storeName',
      minWidth: '16rem',
      render: (store) =>
        editingStoreKey === store.id ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              autoFocus
              value={storeNameDraft}
              onChange={(event) => setStoreNameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleStoreNameSave(store)
                } else if (event.key === 'Escape') {
                  handleStoreNameCancel()
                }
              }}
              aria-label={`Store name for ${store.storeNo}`}
              className="h-9 min-w-48 rounded border border-gray-300 px-3 text-sm text-black outline-none focus:border-red-600 focus:ring-1 focus:ring-red-600"
            />
            <button
              type="button"
              onClick={() => handleStoreNameSave(store)}
              disabled={!storeNameDraft.trim()}
              className="h-9 rounded bg-red-600 px-3 text-xs font-bold uppercase tracking-wider text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Save
            </button>
            <button
              type="button"
              onClick={handleStoreNameCancel}
              className="h-9 rounded border border-gray-300 px-3 text-xs font-bold uppercase tracking-wider text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-black">{store.storeName}</span>
            <button
              type="button"
              onClick={() => {
                setEditingStoreKey(store.id)
                setStoreNameDraft(store.storeName)
              }}
              aria-label={`Edit store name ${store.storeName}`}
              title="Edit store name"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-gray-400 opacity-0 transition-opacity hover:bg-gray-100 hover:text-gray-700 group-hover/row:opacity-100 focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-red-600 [@media(hover:none)]:opacity-100"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          </div>
        ),
    },
    {
      header: 'Date',
      key: 'date',
      noWrap: true,
      render: (store) => (
        <span className="text-sm text-gray-700">{formatSubmissionDate(store.date)}</span>
      ),
    },
    {
      header: 'Created By',
      key: 'createdBy',
      minWidth: '14rem',
      render: (store) => (
        <span className="text-sm text-gray-700">{store.createdBy || '—'}</span>
      ),
    },
    {
      header: 'Images',
      key: 'imageCount',
      align: 'center',
      noWrap: true,
      render: (store) =>
        store.imageCount === 0 ? (
          <span className="font-semibold text-gray-500">No images</span>
        ) : (
          <span className="font-bold text-red-600">
            {store.imageCount} {store.imageCount === 1 ? 'image' : 'images'}
          </span>
        ),
    },
    {
      header: 'Actions',
      key: 'actions',
      align: 'center',
      noWrap: true,
      render: (store) => (
        <button
          type="button"
          onClick={() => setViewingTicketKey(store.id)}
          disabled={store.imageCount === 0}
          className="rounded bg-black px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          View
        </button>
      ),
    },
  ]

  return (
    <Layout
      activeItem="images"
      title="Image Gallery"
      user={{ name: 'Administrator', role: 'Admin', initials: 'AD' }}
      onNavigate={handleNavigate}
      notificationCount={3}
    >
      <div className="mx-auto flex h-auto flex-col space-y-4 overflow-visible lg:h-[calc(100vh-110px)] lg:overflow-hidden">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:shrink-0">
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-gray-400">
              <span>Masters</span>
              <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M9 5l7 7-7 7"
                />
              </svg>
              <span className="text-red-600">Images</span>
            </div>
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-black text-white ring-1 ring-neutral-900">
                <ImageIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl font-bold tracking-tight text-black">Image Gallery</h2>
                <p className="text-xs text-gray-500">
                  Browse report images by store and date range.
                </p>
              </div>
            </div>
          </div>
          <form
            onSubmit={handleReportSearch}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="rounded border border-gray-200 bg-white p-3 shadow-sm">
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Report forms
                </span>
                <details ref={reportFormsDropdownRef} className="group relative">
                  <summary
                    className="flex h-10 min-w-48 cursor-pointer list-none items-center justify-between gap-3 rounded border border-gray-200 bg-white px-3 text-sm text-black outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 [&::-webkit-details-marker]:hidden"
                    aria-label="Choose report forms"
                  >
                    <span className="truncate">
                      {reportFormsLoading
                        ? 'Loading report forms...'
                        : reportFormsError
                          ? 'Report forms unavailable'
                          : selectedFormIds.length
                            ? `${selectedFormIds.length} form${selectedFormIds.length === 1 ? '' : 's'} selected`
                            : 'Select report forms'}
                    </span>
                    <span aria-hidden="true" className="text-gray-400">
                      ▾
                    </span>
                  </summary>
                  <div className="absolute right-0 z-20 mt-1 max-h-64 w-72 overflow-y-auto rounded border border-gray-200 bg-white p-2 shadow-lg">
                    {reportFormsLoading ? (
                      <p className="px-2 py-2 text-sm text-gray-500">Loading report forms...</p>
                    ) : reportFormsError ? (
                      <p className="px-2 py-2 text-sm text-red-700">{reportFormsError}</p>
                    ) : reportForms.length === 0 ? (
                      <p className="px-2 py-2 text-sm text-gray-500">No report forms available.</p>
                    ) : (
                      reportForms.map((form) => {
                        const formId = String(form.id)
                        return (
                          <label
                            key={form.id}
                            className="flex cursor-pointer items-start gap-2 rounded px-2 py-2 text-sm text-gray-700 hover:bg-gray-50"
                          >
                            <input
                              type="checkbox"
                              checked={selectedFormIds.includes(formId)}
                              onChange={(event) => {
                                const isChecked = event.target.checked
                                setSelectedFormIds((currentFormIds) =>
                                  isChecked
                                    ? [...currentFormIds, formId]
                                    : currentFormIds.filter((currentId) => currentId !== formId),
                                )
                              }}
                              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-600"
                            />
                            <span>{form.name}</span>
                          </label>
                        )
                      })
                    )}
                  </div>
                </details>
              </div>
              {reportFormsError && (
                <span className="mt-1 block text-xs text-red-700">{reportFormsError}</span>
              )}
            </div>
            <section className="rounded border border-gray-200 bg-white p-3 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex flex-1 items-center gap-2 sm:min-w-36">
                  <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    From
                  </span>
                  <input
                    type="date"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(event) => setFromDate(event.target.value)}
                    required
                    className="h-10 min-w-0 flex-1 rounded border border-gray-200 px-3 text-sm text-black outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600"
                  />
                </label>
                <label className="flex flex-1 items-center gap-2 sm:min-w-36">
                  <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    To
                  </span>
                  <input
                    type="date"
                    value={toDate}
                    min={fromDate || undefined}
                    onChange={(event) => setToDate(event.target.value)}
                    required
                    className="h-10 min-w-0 flex-1 rounded border border-gray-200 px-3 text-sm text-black outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600"
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFromDate('')
                      setToDate('')
                      setTickets([])
                      setSelectedTicketKeys([])
                      setStoreNameOverrides({})
                      setEditingStoreKey(null)
                      setStoreNameDraft('')
                      setViewingTicketKey(null)
                      setSelectedImage(null)
                      setReportError('')
                      setHasSearched(false)
                    }}
                    disabled={
                      (!fromDate && !toDate && !hasSearched) || reportLoading || pdfExportLoading
                    }
                    className="inline-flex h-10 items-center justify-center gap-2 rounded bg-black px-4 text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <X className="h-4 w-4" />
                    Clear dates
                  </button>
                  <button
                    type="submit"
                    disabled={
                      selectedFormIds.length === 0 ||
                      !fromDate ||
                      !toDate ||
                      Boolean(invalidRange) ||
                      reportLoading ||
                      pdfExportLoading
                    }
                    className="inline-flex h-10 items-center justify-center rounded bg-red-600 px-4 text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {reportLoading ? 'Loading...' : 'Submit'}
                  </button>
                </div>
              </div>
              {invalidRange && (
                <p className="mt-2 text-xs text-red-700">
                  The start date must be on or before the end date.
                </p>
              )}
            </section>
          </form>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-stretch lg:shrink-0">
          <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded border border-gray-200 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                Tickets Found
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-black text-black">{tickets.length}</span>
                <span className="text-[10px] font-medium text-gray-400">report tickets</span>
              </div>
            </div>
            <div className="rounded border border-gray-200 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                Report Images
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-black text-red-600">{imageCount}</span>
                <span className="text-[10px] font-medium text-gray-400">
                  proof and receipt images
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-col items-start justify-center gap-2 sm:items-end">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={selectedTickets.length === 0 || reportLoading || pdfExportLoading}
              className="inline-flex h-10 items-center justify-center gap-2 rounded bg-black px-4 text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FileDown className="h-4 w-4" />
              Export to PDF
            </button>
            {pdfExportError && (
              <span role="alert" className="text-xs text-red-700">
                {pdfExportError}
              </span>
            )}
          </div>
        </div>

        {reportLoading ? (
          <div className="rounded border border-gray-200 bg-white px-5 py-12 text-center text-sm text-gray-500 shadow-sm">
            Loading report images...
          </div>
        ) : reportError ? (
          <div
            role="alert"
            className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {reportError}
          </div>
        ) : !hasSearched ? (
          <div className="rounded border border-gray-200 bg-white px-5 py-12 text-center shadow-sm">
            <ImageIcon className="mx-auto h-8 w-8 text-red-600" />
            <h3 className="mt-3 text-sm font-bold text-black">Choose a form and date range</h3>
            <p className="mt-1 text-sm text-gray-500">
              Submit the filters to load store proof-of-work and receipt images.
            </p>
          </div>
        ) : tickets.length > 0 ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <DynamicTable
              data={ticketRows}
              searchFields={['storeNo', 'storeName', 'ticketId', 'createdBy']}
              columns={ticketColumns}
              sortBy="date"
              registryLabel="Store Image Gallery"
              footerLabel="Ticket report results"
              footerMeta={`${selectedTickets.length} tickets selected for PDF`}
            />
          </div>
        ) : (
          <div className="rounded border border-gray-200 bg-white px-5 py-12 text-center shadow-sm">
            <ImageIcon className="mx-auto h-8 w-8 text-red-600" />
            <h3 className="mt-3 text-sm font-bold text-black">No report images found</h3>
            <p className="mt-1 text-sm text-gray-500">Try a different report form or date range.</p>
          </div>
        )}
      </div>
      {viewingTicket && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setViewingTicketKey(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Images for ticket ${viewingTicket.ticketId}`}
            className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-gray-200 p-4">
              <div>
                <h2 className="text-base font-bold text-black">{viewingTicket.storeName}</h2>
                <p className="mt-1 text-xs text-gray-500">
                  Store No: {viewingTicket.storeNo} · Ticket: {viewingTicket.ticketId} ·{' '}
                  {viewingTicket.images.length}{' '}
                  {viewingTicket.images.length === 1 ? 'image' : 'images'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingTicketKey(null)}
                aria-label="Close store images"
                className="rounded p-2 text-gray-600 transition hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-red-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 space-y-6 overflow-y-auto p-4">
              {groupImagesByCreator(
                viewingTicket.images,
                viewingTicket.creatorNames,
              ).map((group) => (
                <section key={group.key}>
                  <h3 className="mb-3 border-b border-gray-200 pb-2 text-sm font-bold text-black">
                    {group.creatorName}
                  </h3>
                  {group.images.length > 0 ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                      {group.images.map((image, index) => (
                        <figure
                          key={`${image.ticketId}-${image.submissionKey}-${image.label}-${image.index}-${index}`}
                          className="overflow-hidden rounded border border-gray-200 bg-gray-50"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedImage({
                                ...image,
                                storeName: viewingTicket.storeName,
                                storeNo: viewingTicket.storeNo,
                              })
                            }
                            aria-label={`View ${image.label} for ticket ${viewingTicket.ticketId}`}
                            className="group relative block w-full cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-inset focus:ring-red-600"
                          >
                            <img
                              src={image.src}
                              alt={`${image.label} for ticket ${viewingTicket.ticketId}`}
                              loading="lazy"
                              className="h-64 w-full bg-gray-50 object-contain sm:h-72"
                            />
                            <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-xs font-bold uppercase tracking-wider text-white opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100 group-focus-visible:bg-black/35 group-focus-visible:opacity-100">
                              Click to view
                            </span>
                          </button>
                          <figcaption className="border-t border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700">
                            <div>{image.label}</div>
                            <div className="mt-1 font-normal text-gray-600">
                              Date: {formatSubmissionDate(image.createdAt)}
                            </div>
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">No images for this creator.</p>
                  )}
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
      {selectedImage && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setSelectedImage(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedImage.label} image for ${selectedImage.storeName}`}
            className="flex h-full max-h-[95vh] w-full max-w-6xl flex-col"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 py-3 text-white">
              <div>
                <p className="text-sm font-bold">{selectedImage.storeName}</p>
                <p className="mt-1 text-xs text-gray-300">
                  Store No: {selectedImage.storeNo} · {selectedImage.label} ·{' '}
                  {selectedImage.ticketId}
                </p>
                <p className="mt-1 text-xs text-gray-300">
                  Date: {formatSubmissionDate(selectedImage.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedImage(null)}
                aria-label="Close image viewer"
                className="rounded p-2 text-white transition hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <img
                src={selectedImage.src}
                alt={`${selectedImage.label} for ${selectedImage.storeName}`}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
      {(reportLoading || pdfExportLoading) && (
        <LoadingOverlay
          title={reportLoading ? 'Fetching report images' : 'Exporting report PDF'}
          message={
            reportLoading
              ? 'Loading the selected report forms and store images. This may take a little while.'
              : 'Cropping images and preparing your landscape PDF. Please keep this page open.'
          }
        />
      )}
    </Layout>
  )
}
