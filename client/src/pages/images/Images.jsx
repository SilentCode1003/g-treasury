import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, FileDown, Image as ImageIcon, Pencil, X } from 'lucide-react'
import jsPDF from 'jspdf'
import Layout from '../components/Layout'
import DynamicTable from '../components/DynamicTable'
import LoadingOverlay from '../components/LoadingOverlay'
import { apiClient } from '../../api/axios'

const IMAGE_SEARCH_FIELDS = ['storeNo', 'storeName', 'report', 'ticketId', 'createdBy']
const REPORT_PREVIEW_LENGTH = 140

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
    const creatorName = typeof submission?.create_by === 'string' ? submission.create_by.trim() : ''

    if (
      creatorName &&
      !creatorNames.some((existingName) => existingName.toLowerCase() === creatorName.toLowerCase())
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

const getTicketReport = (ticket) => {
  const submissions = Array.isArray(ticket.form_submissions) ? ticket.form_submissions : []
  let latestReport = ''
  let latestReportTimestamp = 0

  submissions.forEach((submission) => {
    const report =
      typeof submission?.responses?.report === 'string' ? submission.responses.report.trim() : ''
    if (!report) return

    const timestamp = getDateTimestamp(submission?.created_at)
    if (!latestReport || timestamp >= latestReportTimestamp) {
      latestReport = report
      latestReportTimestamp = timestamp
    }
  })

  return latestReport || '—'
}

const ReportCell = ({ report }) => {
  const [expanded, setExpanded] = useState(false)
  const isLong = report.length > REPORT_PREVIEW_LENGTH
  const preview = isLong
    ? `${report.slice(0, REPORT_PREVIEW_LENGTH).trimEnd()}…`
    : report

  return (
    <div>
      <span className="text-sm text-gray-700">{expanded ? report : preview}</span>
      {isLong && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation()
            setExpanded((currentExpanded) => !currentExpanded)
          }}
          className="ml-1 text-xs font-semibold text-red-600 hover:text-red-700 focus:outline-none focus:underline"
        >
          {expanded ? 'See less' : 'See more'}
        </button>
      )}
    </div>
  )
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
      const createdBy = typeof submission?.create_by === 'string' ? submission.create_by.trim() : ''
      const createdAt = typeof submission?.created_at === 'string' ? submission.created_at : ''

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

const mergeReportTickets = (ticketsById, formId, reportTickets, ticketIndexOffset = 0) => {
  reportTickets.forEach((ticket, ticketIndex) => {
    const ticketKey = ticket.ticket_id || `${formId}:${ticketIndexOffset + ticketIndex}`
    const existingTicket = ticketsById.get(ticketKey)

    if (!existingTicket) {
      ticketsById.set(ticketKey, ticket)
      return
    }

    const existingSubmissions = Array.isArray(existingTicket.form_submissions)
      ? existingTicket.form_submissions
      : []
    const ticketSubmissions = Array.isArray(ticket.form_submissions) ? ticket.form_submissions : []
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

const cropImageToSquare = async (src, maxOutputSize) => {
  const isDataUrl = src.startsWith('data:image/')
  const imageBlob = isDataUrl
    ? null
    : (
        await apiClient.get('/report-images/proxy', {
          params: { url: src },
          responseType: 'blob',
        })
      ).data
  const imageSrc = isDataUrl ? src : URL.createObjectURL(imageBlob)

  return new Promise((resolve, reject) => {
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
        const outputType =
          src.startsWith('data:image/png') || imageBlob?.type === 'image/png'
            ? 'image/png'
            : 'image/jpeg'
        resolve(canvas.toDataURL(outputType, 0.92))
      } catch (error) {
        reject(error)
      } finally {
        if (!isDataUrl) URL.revokeObjectURL(imageSrc)
      }
    }

    source.onerror = () => {
      if (!isDataUrl) URL.revokeObjectURL(imageSrc)
      reject(new Error('Unable to load a report image for PDF export.'))
    }
    source.src = imageSrc
  })
}

const exportStoresToPdf = async (stores, fromDate, toDate) => {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 28
  const contentWidth = pageWidth - margin * 2
  const gap = 8

  for (const [storeIndex, store] of stores.entries()) {
    if (storeIndex > 0) {
      doc.addPage('a4', 'landscape')
    }

    doc.setFont('helvetica')
    const titleFontSize = 36
    const titleLineHeight = titleFontSize * 1.2
    const title = `${store.storeNo} ${store.storeName}`
    doc.setFontSize(titleFontSize)
    const titleLines = doc.splitTextToSize(title, contentWidth)
    const titleY = margin + titleFontSize * 0.65
    const contentTop =
      titleY + (titleLines.length - 1) * titleLineHeight + titleFontSize * 0.45 + gap
    const contentHeight = pageHeight - contentTop - margin

    doc.text(titleLines, pageWidth / 2, titleY, {
      align: 'center',
      lineHeightFactor: 1.2,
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
  const [selectedImageIdsByTicket, setSelectedImageIdsByTicket] = useState({})
  const [storeNameOverrides, setStoreNameOverrides] = useState({})
  const [editingStoreKey, setEditingStoreKey] = useState(null)
  const [storeNameDraft, setStoreNameDraft] = useState('')
  const [viewingTicketKey, setViewingTicketKey] = useState(null)
  const [reportLoading, setReportLoading] = useState(false)
  const [reportProgress, setReportProgress] = useState({
    completedForms: 0,
    totalForms: 0,
    ticketsFetched: 0,
    failedForms: 0,
  })
  const [reportCancelled, setReportCancelled] = useState(false)
  const [pdfExportLoading, setPdfExportLoading] = useState(false)
  const [reportError, setReportError] = useState('')
  const [hasSearched, setHasSearched] = useState(false)
  const [selectedImage, setSelectedImage] = useState(null)
  const [pdfExportError, setPdfExportError] = useState('')
  const reportFormsDropdownRef = useRef(null)
  const reportRequestControllerRef = useRef(null)
  const reportRequestIdRef = useRef(0)
  const reportTicketsRef = useRef(new Map())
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
      reportRequestIdRef.current += 1
      reportRequestControllerRef.current?.abort()
    }
  }, [])

  const invalidRange = fromDate && toDate && fromDate > toDate
  const allReportFormsSelected =
    reportForms.length > 0 &&
    reportForms.every((form) => selectedFormIds.includes(String(form.id)))
  const ticketRows = useMemo(
    () =>
      tickets.map((ticket, index) => {
        const { key, storeNo, storeName } = getTicketStoreDetails(ticket)
        const ticketId = ticket.ticket_id || `Ticket ${index + 1}`
        const id = getTicketRowId(ticket, index)
        const images = getTicketImages(ticket).map((image, imageIndex) => ({
          ...image,
          ticketId,
          selectionId: `${id}:${image.submissionKey}:${image.label}:${image.index}:${imageIndex}`,
        }))
        const creatorNames = getTicketCreatorNames(ticket)

        return {
          id,
          key,
          storeNo,
          storeName: storeNameOverrides[key] ?? storeName,
          report: getTicketReport(ticket),
          ticketId,
          date: getTicketDate(ticket),
          creatorNames,
          createdBy: creatorNames.join(', '),
          images,
          imageCount: images.length,
        }
      }),
    [tickets, storeNameOverrides],
  )
  const imageCount = useMemo(
    () => ticketRows.reduce((count, ticket) => count + ticket.imageCount, 0),
    [ticketRows],
  )
  const selectedTicketKeySet = useMemo(() => new Set(selectedTicketKeys), [selectedTicketKeys])
  const selectedTickets = useMemo(
    () => ticketRows.filter((ticket) => selectedTicketKeySet.has(ticket.id)),
    [ticketRows, selectedTicketKeySet],
  )
  const selectedPdfStores = useMemo(() => {
    return selectedTickets
      .map((ticket) => {
        const selectedImageIds = selectedImageIdsByTicket[ticket.id]
        const images = selectedImageIds
          ? ticket.images.filter((image) => selectedImageIds.includes(image.selectionId))
          : ticket.images

        return {
          key: ticket.id,
          storeNo: ticket.storeNo,
          storeName: ticket.storeName,
          ticketId: ticket.ticketId,
          images,
        }
      })
      .filter((ticket) => ticket.images.length > 0)
  }, [selectedTickets, selectedImageIdsByTicket])
  const selectedPdfImageCount = selectedPdfStores.reduce(
    (count, store) => count + store.images.length,
    0,
  )
  const allTicketsSelected = ticketRows.length > 0 && selectedTickets.length === ticketRows.length
  const viewingTicket = ticketRows.find((ticket) => ticket.id === viewingTicketKey)
  const selectedViewingImageIds = viewingTicket
    ? (selectedImageIdsByTicket[viewingTicket.id] ??
      viewingTicket.images.map((image) => image.selectionId))
    : []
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

    reportRequestControllerRef.current?.abort()
    const controller = new AbortController()
    const requestId = reportRequestIdRef.current + 1
    reportRequestIdRef.current = requestId
    reportRequestControllerRef.current = controller
    reportTicketsRef.current = new Map()

    setReportLoading(true)
    setReportProgress({
      completedForms: 0,
      totalForms: selectedFormIds.length,
      ticketsFetched: 0,
      failedForms: 0,
    })
    setReportCancelled(false)
    setReportError('')
    setHasSearched(true)
    setTickets([])
    setStoreNameOverrides({})
    setEditingStoreKey(null)
    setStoreNameDraft('')
    setSelectedTicketKeys([])
    setSelectedImageIdsByTicket({})
    setViewingTicketKey(null)
    setSelectedImage(null)

    const ticketsById = new Map()
    reportTicketsRef.current = ticketsById
    const failedFormIds = []
    let nextFormIndex = 0
    let completedForms = 0

    try {
      const fetchNextForm = async () => {
        while (!controller.signal.aborted) {
          const formIndex = nextFormIndex
          nextFormIndex += 1
          if (formIndex >= selectedFormIds.length) return

          const formId = selectedFormIds[formIndex]

          try {
            const response = await apiClient.get('/report/by-form', {
              params: {
                date_from: fromDate,
                date_to: toDate,
                form_id: formId,
              },
              signal: controller.signal,
            })
            if (controller.signal.aborted) return

            const reportTickets = response.data?.data?.tickets
            if (!Array.isArray(reportTickets)) {
              throw new Error('The report service returned an invalid ticket response.')
            }

            const chunkSize = 250
            for (let offset = 0; offset < reportTickets.length; offset += chunkSize) {
              if (controller.signal.aborted) return

              mergeReportTickets(
                ticketsById,
                formId,
                reportTickets.slice(offset, offset + chunkSize),
                offset,
              )
              setReportProgress({
                completedForms,
                totalForms: selectedFormIds.length,
                ticketsFetched: ticketsById.size,
                failedForms: failedFormIds.length,
              })
              if (offset + chunkSize < reportTickets.length) {
                await new Promise((resolve) => window.setTimeout(resolve, 0))
              }
            }
          } catch {
            if (controller.signal.aborted) return
            failedFormIds.push(formId)
          } finally {
            if (!controller.signal.aborted) {
              completedForms += 1
              setReportProgress({
                completedForms,
                totalForms: selectedFormIds.length,
                ticketsFetched: ticketsById.size,
                failedForms: failedFormIds.length,
              })
            }
          }
        }
      }

      const workerCount = Math.min(2, selectedFormIds.length)
      await Promise.all(Array.from({ length: workerCount }, () => fetchNextForm()))

      if (requestId !== reportRequestIdRef.current) return

      setTickets(Array.from(ticketsById.values()))
      setSelectedTicketKeys([])
      setSelectedImageIdsByTicket({})

      if (controller.signal.aborted) {
        setReportCancelled(true)
      } else if (failedFormIds.length > 0) {
        const failedFormNames = failedFormIds.map(
          (formId) =>
            reportForms.find((form) => String(form.id) === String(formId))?.name || String(formId),
        )
        const failureSummary =
          failedFormNames.length <= 3
            ? failedFormNames.join(', ')
            : `${failedFormNames.slice(0, 3).join(', ')} and ${failedFormNames.length - 3} more`

        setReportError(
          `Unable to load ${failedFormIds.length} form(s): ${failureSummary}. Showing the forms that loaded successfully.`,
        )
      }
    } catch (error) {
      if (requestId === reportRequestIdRef.current && !controller.signal.aborted) {
        setTickets(Array.from(ticketsById.values()))
        setReportError(error.response?.data?.message || 'Unable to load report images.')
      }
    } finally {
      if (requestId === reportRequestIdRef.current) {
        setReportLoading(false)
        reportRequestControllerRef.current = null
      }
    }
  }

  const handleCancelReportSearch = () => {
    reportRequestIdRef.current += 1
    reportRequestControllerRef.current?.abort()
    reportRequestControllerRef.current = null
    setTickets(Array.from(reportTicketsRef.current.values()))
    setReportCancelled(true)
    setReportLoading(false)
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

  const handleTicketSelectionChange = (ticket, isSelected) => {
    setSelectedTicketKeys((currentKeys) => {
      if (isSelected) {
        return currentKeys.includes(ticket.id) ? currentKeys : [...currentKeys, ticket.id]
      }

      return currentKeys.filter((key) => key !== ticket.id)
    })

    if (isSelected) {
      setViewingTicketKey(ticket.id)
      return
    }

    setSelectedImageIdsByTicket((currentSelections) => {
      const nextSelections = { ...currentSelections }
      delete nextSelections[ticket.id]
      return nextSelections
    })
    setViewingTicketKey((currentKey) => (currentKey === ticket.id ? null : currentKey))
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
            onChange={() => {
              setSelectedTicketKeys(allTicketsSelected ? [] : ticketRows.map((ticket) => ticket.id))
              setSelectedImageIdsByTicket({})
            }}
            disabled={reportLoading || pdfExportLoading}
            aria-label="Select all tickets for PDF export"
            className="h-4 w-4 rounded border-gray-300 accent-black focus:ring-white"
          />
        </label>
      ),
      render: (store) => (
        <input
          type="checkbox"
          checked={selectedTicketKeySet.has(store.id)}
          disabled={reportLoading || pdfExportLoading}
          aria-label={`Include ticket ${store.ticketId} in PDF export`}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            handleTicketSelectionChange(store, event.target.checked)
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
      header: 'Report',
      key: 'report',
      minWidth: '14rem',
      render: (store) => <ReportCell report={store.report} />,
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
      render: (store) => <span className="text-sm text-gray-700">{store.createdBy || '—'}</span>,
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
        <div className="flex flex-col gap-4 2xl:flex-row 2xl:items-end 2xl:justify-between 2xl:shrink-0">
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
            className="flex w-full min-w-0 flex-col gap-3 2xl:flex-row 2xl:items-end"
          >
            <div className="w-full min-w-0 rounded border border-gray-200 bg-white p-3 shadow-sm 2xl:w-auto 2xl:shrink-0">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Report forms
                </span>
                <details
                  ref={reportFormsDropdownRef}
                  className="group relative min-w-0 flex-1 2xl:flex-none"
                >
                  <summary
                    className="flex h-10 w-full min-w-0 cursor-pointer list-none items-center justify-between gap-3 rounded border border-gray-200 bg-white px-3 text-sm text-black outline-none transition focus:border-red-600 focus:ring-1 focus:ring-red-600 2xl:min-w-48 [&::-webkit-details-marker]:hidden"
                    aria-label="Choose report forms"
                  >
                    <span className="min-w-0 truncate">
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
                  <div className="absolute right-0 z-20 mt-1 max-h-64 w-72 max-w-[calc(100vw_-_2rem)] overflow-y-auto rounded border border-gray-200 bg-white p-2 shadow-lg">
                    {reportFormsLoading ? (
                      <p className="px-2 py-2 text-sm text-gray-500">Loading report forms...</p>
                    ) : reportFormsError ? (
                      <p className="px-2 py-2 text-sm text-red-700">{reportFormsError}</p>
                    ) : reportForms.length === 0 ? (
                      <p className="px-2 py-2 text-sm text-gray-500">No report forms available.</p>
                    ) : (
                      <>
                        <label className="flex cursor-pointer items-start gap-2 rounded border-b border-gray-100 px-2 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                          <input
                            type="checkbox"
                            checked={allReportFormsSelected}
                            onChange={() =>
                              setSelectedFormIds(
                                allReportFormsSelected
                                  ? []
                                  : reportForms.map((form) => String(form.id)),
                              )
                            }
                            aria-label="Check all report forms"
                            className="mt-0.5 h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-600"
                          />
                          <span>Check all</span>
                        </label>
                        {reportForms.map((form) => {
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
                        })}
                      </>
                    )}
                  </div>
                </details>
              </div>
              {reportFormsError && (
                <span className="mt-1 block text-xs text-red-700">{reportFormsError}</span>
              )}
            </div>
            <section className="w-full min-w-0 flex-1 rounded border border-gray-200 bg-white p-3 shadow-sm">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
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
                      reportTicketsRef.current = new Map()
                      setSelectedTicketKeys([])
                      setSelectedImageIdsByTicket({})
                      setStoreNameOverrides({})
                      setEditingStoreKey(null)
                      setStoreNameDraft('')
                      setViewingTicketKey(null)
                      setSelectedImage(null)
                      setReportError('')
                      setReportCancelled(false)
                      setReportProgress({
                        completedForms: 0,
                        totalForms: 0,
                        ticketsFetched: 0,
                        failedForms: 0,
                      })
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
              disabled={
                selectedTickets.length === 0 ||
                selectedPdfImageCount === 0 ||
                reportLoading ||
                pdfExportLoading
              }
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
            {reportCancelled && (
              <p className="rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                Loading cancelled. Showing the {tickets.length.toLocaleString()} tickets fetched so
                far.
              </p>
            )}
            {reportError && (
              <p
                role="alert"
                className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {reportError}
              </p>
            )}
            <DynamicTable
              data={ticketRows}
              searchFields={IMAGE_SEARCH_FIELDS}
              columns={ticketColumns}
              sortBy="date"
              pageSize={100}
              registryLabel="Store Image Gallery"
              footerLabel="Ticket report results"
              footerMeta={`${selectedTickets.length} tickets · ${selectedPdfImageCount} images selected for PDF`}
            />
          </div>
        ) : reportCancelled ? (
          <div className="rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Loading cancelled before any tickets were fetched.
          </div>
        ) : reportError ? (
          <div
            role="alert"
            className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {reportError}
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
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 p-4">
              <div>
                <h2 className="text-base font-bold text-black">{viewingTicket.storeName}</h2>
                <p className="mt-1 text-xs text-gray-500">
                  Store No: {viewingTicket.storeNo} · Ticket: {viewingTicket.ticketId} ·{' '}
                  {viewingTicket.images.length}{' '}
                  {viewingTicket.images.length === 1 ? 'image' : 'images'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-gray-500">
                  {selectedViewingImageIds.length} of {viewingTicket.images.length} selected
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedImageIdsByTicket((currentSelections) => ({
                      ...currentSelections,
                      [viewingTicket.id]: viewingTicket.images.map((image) => image.selectionId),
                    }))
                  }
                  disabled={
                    selectedViewingImageIds.length === viewingTicket.images.length ||
                    reportLoading ||
                    pdfExportLoading
                  }
                  className="rounded bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Check all
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedImageIdsByTicket((currentSelections) => ({
                      ...currentSelections,
                      [viewingTicket.id]: [],
                    }))
                  }
                  disabled={
                    selectedViewingImageIds.length === 0 || reportLoading || pdfExportLoading
                  }
                  className="rounded bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Uncheck all
                </button>
                <button
                  type="button"
                  onClick={() => setViewingTicketKey(null)}
                  aria-label="Close store images"
                  className="rounded p-2 text-gray-600 transition hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-red-600"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="min-h-0 space-y-6 overflow-y-auto p-4">
              {groupImagesByCreator(viewingTicket.images, viewingTicket.creatorNames).map(
                (group) => (
                  <section key={group.key}>
                    <h3 className="mb-3 border-b border-gray-200 pb-2 text-sm font-bold text-black">
                      {group.creatorName}
                    </h3>
                    {group.images.length > 0 ? (
                      <div className="grid grid-cols-6 gap-2">
                        {group.images.map((image, index) => (
                          <figure
                            key={`${image.ticketId}-${image.submissionKey}-${image.label}-${image.index}-${index}`}
                            className={`group relative min-w-0 overflow-hidden rounded border-4 transition-colors ${
                              selectedViewingImageIds.includes(image.selectionId)
                                ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500'
                                : 'border-gray-200 bg-gray-50'
                            } has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-600`}
                          >
                            <input
                              type="checkbox"
                              checked={selectedViewingImageIds.includes(image.selectionId)}
                              disabled={reportLoading || pdfExportLoading}
                              aria-label={`Include ${image.label} image ${image.index + 1} in PDF export`}
                              onChange={(event) => {
                                const isSelected = event.target.checked
                                const allImageIds = viewingTicket.images.map(
                                  (ticketImage) => ticketImage.selectionId,
                                )

                                setSelectedImageIdsByTicket((currentSelections) => {
                                  const currentImageIds =
                                    currentSelections[viewingTicket.id] ?? allImageIds
                                  const nextImageIds = isSelected
                                    ? [...new Set([...currentImageIds, image.selectionId])]
                                    : currentImageIds.filter(
                                        (imageId) => imageId !== image.selectionId,
                                      )

                                  return {
                                    ...currentSelections,
                                    [viewingTicket.id]: nextImageIds,
                                  }
                                })
                              }}
                              className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                            />
                            <div className="relative">
                              <img
                                src={image.src}
                                alt={`${image.label} for ticket ${viewingTicket.ticketId}`}
                                loading="lazy"
                                className="h-[8rem] w-full min-w-0 max-w-full bg-gray-50 object-contain"
                              />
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
                                className="pointer-events-none absolute right-1/50 top-1/6 z-20 -translate-y-1/2 cursor-pointer rounded-lg bg-white p-1.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-white focus-visible:pointer-events-auto focus-visible:opacity-100 focus:ring-offset-2"
                              >
                                <Eye className="h-5 w-5 text-blue-600" aria-hidden="true" />
                              </button>
                            </div>
                            <figcaption className="border-t border-gray-200 bg-white px-2 py-1 text-[10px] font-semibold text-gray-700">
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
                ),
              )}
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
          progress={
            reportLoading
              ? `Fetched ${reportProgress.ticketsFetched.toLocaleString()} tickets from ${reportProgress.completedForms} of ${reportProgress.totalForms} forms${
                  reportProgress.failedForms ? ` (${reportProgress.failedForms} failed)` : ''
                }.`
              : undefined
          }
          onCancel={reportLoading ? handleCancelReportSearch : undefined}
        />
      )}
    </Layout>
  )
}
