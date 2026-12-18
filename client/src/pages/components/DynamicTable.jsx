import React, { useState, useMemo, useRef, useDeferredValue, useEffect } from 'react'

/**
 * Column config:
 * {
 *   header: 'Title',
 *   key: 'title',
 *   align: 'left' | 'center' | 'right',
 *   overflow: 'wrap' | 'clamp' | 'truncate',  // NEW - how long text is handled (default: 'wrap')
 *   maxWidth: '20rem',                        // NEW - optional max width of the cell text
 *   noWrap: true,                          // NEW - keep on one line (auto-on for id/date/total/amount keys)
 *   minWidth: '18rem',                        // NEW - optional min column width (good for Title)
 *   lines: 2,                                 // NEW - used when overflow === 'clamp'
 *   render: (row) => <JSX />,                 // optional custom renderer (bypasses overflow handling)
 *   renderHeader: () => <JSX />,              // optional custom header renderer
 *   rowCheckbox: true,                        // enable row-click toggling for a checkbox column
 * }
 */

// Tailwind needs full class names to exist in the source, so map line counts explicitly
const CLAMP_CLASSES = {
  1: 'line-clamp-1',
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
}

// Forces every nested element inside a cell to wrap instead of truncating, even when a
// column's custom `render` uses `truncate`, `text-ellipsis`, `max-w-*` or `line-clamp-*`.
const WRAP_OVERRIDE =
  '[&_*]:!whitespace-normal [&_*]:!overflow-visible [&_*]:![text-overflow:clip] [&_*]:!max-w-none [&_*]:![-webkit-line-clamp:unset] [&_*]:!break-words'

// Actions column: fixed width, always visible (no hide/show animation)
const ACTIONS_STYLE = { width: '120px', minWidth: '120px', maxWidth: '120px' }

export default function DynamicTable({
  data = [],
  searchFields = [], // Optional keys array. If empty, code will dynamically search all columns
  columns = [], // Structural configuration mapping headers and keys [{header, key, align}]
  registryLabel = 'Corporate Registry',
  footerLabel = 'Core Ledger Alignment Secure',
  footerMeta = 'Registry System Integrated',
  onRowClick = null,
  selectedRowId = null,
  onRowHover = null,
  onRowLeave = null,
  wrapCells = true, // true: long text expands the row height instead of showing "..."
  sortBy = 'id',
  pageSize = 0,
}) {
  // Short, fixed-format columns (dates, totals, ids) should never wrap onto a second line.
  // Set `noWrap: true/false` on a column to override this guess.
  const isNoWrap = (col) =>
    col.noWrap !== undefined ? col.noWrap : /(^id$|date|total|amount)/i.test(col.key || '')

  // Local states managing user interface controls
  const [localSearchQuery, setLocalSearchQuery] = useState('')
  const [selectedColumnKey, setSelectedColumnKey] = useState('All')
  const [selectedColumnValue, setSelectedColumnValue] = useState('All')
  const [currentPage, setCurrentPage] = useState(0)
  const [filteredData, setFilteredData] = useState([])
  const [isFiltering, setIsFiltering] = useState(false)
  const deferredSearchQuery = useDeferredValue(localSearchQuery)
  const rowCheckboxClickRef = useRef(false)
  const hasRowCheckboxColumn = columns.some(
    (col) => col.rowCheckbox || ['checkbox', 'select', 'selected'].includes(col.key),
  )

  // 1. Dynamic Extraction: Pull out unique values for the selected column
  const uniqueColumnValues = useMemo(() => {
    if (!selectedColumnKey || selectedColumnKey === 'All') return []

    const values = data
      .map((item) => {
        const val = item[selectedColumnKey]
        return val !== undefined && val !== null ? String(val) : ''
      })
      .filter(Boolean)

    // Remove duplicates using Set array conversion
    return [...new Set(values)].sort()
  }, [data, selectedColumnKey])

  const searchFieldColumns = useMemo(
    () => columns.map((col) => col.key).filter(Boolean),
    [columns],
  )
  const activeSearchFields = searchFields.length > 0 ? searchFields : searchFieldColumns
  const searchableData = useMemo(
    () =>
      data.map((item) => ({
        item,
        searchText: activeSearchFields
          .map((field) => {
            const value = item[field]
            return value === undefined || value === null ? '' : String(value)
          })
          .join('\u0000')
          .toLowerCase(),
      })),
    [data, activeSearchFields],
  )

  // Handle parent state resets if user switches columns midpoint
  const handleColumnKeyChange = (e) => {
    setSelectedColumnKey(e.target.value)
    setSelectedColumnValue('All') // Reset inner value lookup
    setCurrentPage(0)
  }

  const renderCellValue = (value) => {
    if (value === null || value === undefined) return '—'
    const text = String(value)
    const normalized = text.trim().toLowerCase()

    if (normalized.includes('inactive')) {
      return (
        <span className="inline-flex rounded-full bg-red-100 px-2 py-1 text-[10px] font-semibold text-red-700">
          Inactive
        </span>
      )
    }

    if (normalized.includes('active')) {
      return (
        <span className="inline-flex rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-semibold text-emerald-700">
          Active
        </span>
      )
    }

    return text
  }

  // Wraps the default cell output so long text is handled per column config,
  // and the full value is always available as a hover tooltip.
  const renderDefaultCell = (col, row) => {
    const rawValue = row[col.key]
    const content = renderCellValue(rawValue)

    // Badges / non-text output (e.g. Active / Inactive pills) are returned as-is
    if (typeof content !== 'string') return content

    const overflow = col.overflow || 'wrap'
    const style = col.maxWidth ? { maxWidth: col.maxWidth } : undefined

    if (overflow === 'truncate') {
      return (
        <span title={content} className="block truncate" style={{ maxWidth: col.maxWidth || '20rem' }}>
          {content}
        </span>
      )
    }

    if (overflow === 'clamp') {
      const clampClass = CLAMP_CLASSES[col.lines] || CLAMP_CLASSES[2]
      return (
        <span title={content} className={`block break-words ${clampClass}`} style={style}>
          {content}
        </span>
      )
    }

    // 'wrap' (default): show the whole text, wrapping onto as many lines as needed
    return (
      <span title={content} className="block whitespace-normal break-words" style={style}>
        {content}
      </span>
    )
  }

  const sortedData = useMemo(() => {
    // Comparator: numeric id when possible, fallback to string compare
    const compareByIdDesc = (a, b) => {
      const ai = a && a.id !== undefined && a.id !== null ? Number(a.id) : NaN
      const bi = b && b.id !== undefined && b.id !== null ? Number(b.id) : NaN
      if (!isNaN(ai) && !isNaN(bi)) return bi - ai
      const as = a && a.id ? String(a.id) : ''
      const bs = b && b.id ? String(b.id) : ''
      return bs.localeCompare(as)
    }

    const compareBySortFieldDesc = (a, b) => {
      if (sortBy === 'id') return compareByIdDesc(a, b)

      const aValue = a?.[sortBy]
      const bValue = b?.[sortBy]

      if (sortBy.toLowerCase().includes('date')) {
        const parseDate = (value) => {
          if (typeof value !== 'string' || !value) return 0
          const timestamp = Date.parse(value.replace(' ', 'T'))
          return Number.isNaN(timestamp) ? 0 : timestamp
        }

        return parseDate(bValue) - parseDate(aValue)
      }

      return String(bValue ?? '').localeCompare(String(aValue ?? ''), undefined, {
        numeric: true,
      })
    }

    return searchableData.slice().sort((a, b) => compareBySortFieldDesc(a.item, b.item))
  }, [searchableData, sortBy])

  useEffect(() => {
    const normalizedQuery = deferredSearchQuery.toLowerCase()
    const hasColumnFilter = selectedColumnKey !== 'All' && selectedColumnValue !== 'All'

    if (!normalizedQuery && !hasColumnFilter) {
      setFilteredData(sortedData)
      setIsFiltering(false)
      return
    }

    let active = true
    let timeoutId
    let index = 0
    const matches = []

    const processChunk = () => {
      if (!active) return

      const endIndex = Math.min(index + 2000, sortedData.length)
      for (; index < endIndex; index += 1) {
        const entry = sortedData[index]
        const matchesSearch =
          !normalizedQuery ||
          activeSearchFields.length === 0 ||
          entry.searchText.includes(normalizedQuery)
        let matchesColumnFilter = true

        if (hasColumnFilter) {
          const itemValue = entry.item[selectedColumnKey]
          matchesColumnFilter =
            itemValue !== undefined &&
            itemValue !== null &&
            String(itemValue) === selectedColumnValue
        }

        if (matchesSearch && matchesColumnFilter) {
          matches.push(entry)
        }
      }

      if (index < sortedData.length) {
        timeoutId = window.setTimeout(processChunk, 0)
      } else {
        setFilteredData(matches)
        setIsFiltering(false)
      }
    }

    setIsFiltering(true)
    processChunk()

    return () => {
      active = false
      window.clearTimeout(timeoutId)
    }
  }, [
    sortedData,
    deferredSearchQuery,
    activeSearchFields,
    selectedColumnKey,
    selectedColumnValue,
  ])

  const pageCount =
    pageSize > 0 ? Math.max(1, Math.ceil(filteredData.length / pageSize)) : 1
  const visiblePage = Math.min(currentPage, pageCount - 1)
  const visibleData =
    pageSize > 0
      ? filteredData.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize)
      : filteredData
  const visibleRows = visibleData.map(({ item }) => item)

  useEffect(() => {
    setCurrentPage(0)
  }, [data, deferredSearchQuery, selectedColumnKey, selectedColumnValue])

  const handleTableRowClick = (event, row) => {
    if (rowCheckboxClickRef.current) return

    const target = event.target
    if (!(target instanceof Element)) {
      if (onRowClick) onRowClick(row)
      return
    }

    if (target.closest('label')) return

    if (target.closest('input[type="checkbox"]')) {
      if (onRowClick) onRowClick(row)
      return
    }

    const interactiveTarget = target.closest(
      'button, a, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [contenteditable="true"]',
    )

    if (!interactiveTarget) {
      const checkbox = event.currentTarget.querySelector('input[type="checkbox"]:not(:disabled)')

      if (checkbox) {
        rowCheckboxClickRef.current = true
        try {
          checkbox.click()
        } finally {
          rowCheckboxClickRef.current = false
        }
      }
    }

    if (onRowClick) onRowClick(row)
  }

  return (
    <div className="h-auto lg:flex-1 lg:min-h-0 flex flex-col rounded border border-gray-200 bg-white shadow-sm">
      {/* Controls Sub-Header info readout */}
      <div className="flex flex-col gap-4 bg-gray-900 px-6 py-4 sm:flex-row sm:items-center sm:justify-between lg:shrink-0">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-gray-100">
            {registryLabel}
          </h3>
          <p className="text-[11px] text-gray-400" aria-live="polite">
            {isFiltering
              ? `Searching ${data.length.toLocaleString()} entries...`
              : `Showing ${filteredData.length.toLocaleString()} of ${data.length.toLocaleString()} registered entries`}
          </p>
        </div>

        {/* Modern Filtration Control Panel Block (Fixed Contrast/Readability) */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {/* White High-Contrast Text Input Search Bar */}
          <input
            type="text"
            placeholder="Search matching entries..."
            value={localSearchQuery}
            onChange={(e) => {
              setLocalSearchQuery(e.target.value)
              setCurrentPage(0)
            }}
            className="w-full sm:w-48 bg-white text-xs text-gray-800 placeholder-gray-500 rounded border border-gray-300 px-3 py-1.5 font-medium shadow-sm focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 transition-colors"
          />

          {/* Select Component 1: Chooses column targeting option */}
          <select
            value={selectedColumnKey}
            onChange={handleColumnKeyChange}
            className="bg-white text-xs text-gray-800 rounded border border-gray-300 px-2 py-1.5 font-medium shadow-sm focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 transition-colors cursor-pointer"
          >
            <option value="All">Filter By Column...</option>
            {columns.map(
              (col, index) =>
                col.key && (
                  <option key={index} value={col.key}>
                    {col.header}
                  </option>
                ),
            )}
          </select>

          {/* Select Component 2: Unique value targeting dropdown */}
          <select
            value={selectedColumnValue}
            onChange={(e) => {
              setSelectedColumnValue(e.target.value)
              setCurrentPage(0)
            }}
            disabled={selectedColumnKey === 'All'}
            className="bg-white text-xs text-gray-800 rounded border border-gray-300 px-2 py-1.5 font-medium shadow-sm focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 transition-colors cursor-pointer disabled:bg-gray-100 disabled:text-gray-400 disabled:border-gray-200 disabled:cursor-not-allowed"
          >
            <option value="All">All Unique Values</option>
            {uniqueColumnValues.map((value, index) => (
              <option key={index} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table Container
        - Mobile: Natural vertical fluid layout, horizontal side-scroll enabled
        - Desktop (lg): Fixed locked bounding box, inside vertical row scrolling
      */}
      <div className="overflow-x-auto lg:flex-1 lg:overflow-y-auto">
        <table className="w-full text-center border-collapse relative">
          <thead>
            <tr className="border-b border-gray-100 bg-red-600 text-white text-[10px] font-bold uppercase tracking-widest">
              {columns.map((col, idx) => (
                <th
                  key={idx}
                  className={`sticky top-0 z-10 bg-red-600 px-6 py-3 whitespace-nowrap ${col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'}`}
                  style={
                    col.key === 'actions'
                      ? ACTIONS_STYLE
                      : col.minWidth
                        ? { minWidth: col.minWidth }
                        : {}
                  }
                >
                  {col.renderHeader ? col.renderHeader() : col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 text-xs font-medium text-gray-700">
            {visibleRows.length > 0 ? (
              visibleRows.map((row, rowIdx) => (
                <tr
                  key={row.id || rowIdx}
                  onClick={(event) => handleTableRowClick(event, row)}
                  onMouseEnter={() => {
                    onRowHover && onRowHover(row.id)
                  }}
                  onMouseLeave={() => {
                    onRowLeave && onRowLeave()
                  }}
                  className={`group/row ${
                    onRowClick || hasRowCheckboxColumn ? 'cursor-pointer hover:bg-gray-50' : ''
                  } transition-colors has-[:checked]:bg-red-100 has-[:checked]:hover:bg-red-200 ${
                    selectedRowId && row.id === selectedRowId ? 'bg-red-50' : ''
                  }`}
                >
                  {columns.map((col, colIdx) => (
                    <td
                      key={colIdx}
                      className={`px-6 py-3.5 whitespace-normal align-middle ${col.key === 'actions' ? '' : isNoWrap(col) ? '!whitespace-nowrap' : wrapCells ? WRAP_OVERRIDE : ''} ${col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'}`}
                      style={
                        col.key === 'actions'
                          ? ACTIONS_STYLE
                          : col.minWidth
                            ? { minWidth: col.minWidth }
                            : {}
                      }
                    >
                      {/* Execute custom render functions per column context block */}
                      {col.render ? col.render(row) : renderDefaultCell(col, row)}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-6 py-12 text-center text-xs font-medium text-gray-400 uppercase tracking-widest"
                >
                  No tracking records discovered matching selection filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pageSize > 0 && filteredData.length > pageSize && (
        <div className="flex flex-col gap-2 border-t border-gray-100 px-4 py-3 text-xs text-gray-600 sm:flex-row sm:items-center sm:justify-between">
          <span>
            Showing {visiblePage * pageSize + 1}–
            {Math.min((visiblePage + 1) * pageSize, filteredData.length)} of {filteredData.length}{' '}
            matches
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.max(0, page - 1))}
              disabled={visiblePage === 0}
              className="rounded bg-blue-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <span>
              Page {visiblePage + 1} of {pageCount}
            </span>
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.min(pageCount - 1, page + 1))}
              disabled={visiblePage >= pageCount - 1}
              className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Absolute Bottom Ledger Status Footer */}
      <div className="border-t border-gray-100 px-6 py-3 bg-gray-50/30 flex items-center justify-between text-[11px] text-gray-400 lg:shrink-0">
        <span>{footerLabel}</span>
        <span className="font-mono text-[10px]">{footerMeta}</span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------
 * Example usage (put this in the page that renders the table)
 *
 * IMPORTANT: your Title column currently has a custom `render` with a
 * `truncate` class. That is what produces the "..." in your screenshot.
 * Either delete `render` so the new `overflow` option takes over (A),
 * or edit the render itself (B).
 *
 * const columns = [
 *   { header: 'ID', key: 'id', align: 'center' },
 *
 *   // A) Full text, wraps onto multiple lines (no dots)
 *   { header: 'Title', key: 'title', align: 'left', overflow: 'wrap', maxWidth: '24rem' },
 *
 *   // A2) Max 2 lines, then dots, full text on hover
 *   // { header: 'Title', key: 'title', align: 'left', overflow: 'clamp', lines: 2, maxWidth: '24rem' },
 *
 *   // B) Custom render with wrapping instead of truncate
 *   // {
 *   //   header: 'Title',
 *   //   key: 'title',
 *   //   align: 'left',
 *   //   render: (row) => (
 *   //     <span title={row.title} className="block max-w-sm whitespace-normal break-words font-bold text-gray-900">
 *   //       {row.title}
 *   //     </span>
 *   //   ),
 *   // },
 *
 *   { header: 'Company From', key: 'companyFrom', align: 'left', overflow: 'truncate' },
 *   { header: 'Company To', key: 'companyTo', align: 'left', overflow: 'truncate' },
 *   { header: 'Date', key: 'date', align: 'left' },
 *   { header: 'Prepared By', key: 'preparedBy', align: 'left' },
 *   { header: 'Total', key: 'total', align: 'right' },
 *   { header: 'Actions', key: 'actions', align: 'center', render: (row) => <ActionButtons row={row} /> },
 * ]
 * ------------------------------------------------------------------ */