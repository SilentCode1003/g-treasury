import React, { useEffect, useState } from 'react'

export default function LoadingOverlay({ title, message }) {
  const [dotCount, setDotCount] = useState(0)

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setDotCount((currentCount) => (currentCount + 1) % 4)
    }, 450)

    return () => window.clearInterval(intervalId)
  }, [])

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loading-overlay-title"
      aria-describedby="loading-overlay-message"
    >
      <div className="w-full max-w-md overflow-hidden rounded-lg border border-gray-200 bg-white shadow-2xl">
        <div className="h-1.5 bg-red-600" />
        <div className="flex items-center gap-5 p-6">
          <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
            <div className="absolute inset-0 animate-spin rounded-full border-4 border-gray-200 border-t-red-600" />
            <div className="h-2.5 w-2.5 rounded-full bg-black" />
          </div>
          <div>
            <h2
              id="loading-overlay-title"
              className="text-sm font-bold uppercase tracking-wider text-black"
            >
              {title}
            </h2>
            <p id="loading-overlay-message" className="mt-1 text-sm leading-5 text-gray-600">
              {message}
            </p>
            <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.2em] text-red-600">
              Please wait
              <span aria-hidden="true" className="inline-block w-6 text-left tracking-normal">
                {'.'.repeat(dotCount)}
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
